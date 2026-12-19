import { splitTextItems } from "./text-support.js";
import type { DeviceKind, Expression, FileArray, FunctionImplementation, Program, SourceLocation, Statement } from "./ast.js";
import type { FileStorage } from "./file-storage.js";
import { DiagnosticError } from "./diagnostics.js";
import {
  collectFunctionImplementations,
  collectInlineFunctionImplementations,
  expandFunctionCallForSideEffect,
  expandFunctionCallIntoDestination,
  expandFunctionCalls,
  nextTempName,
  type FunctionCallLoweringContext,
  type InlineFunctionImplementation
} from "./function-call-lowering.js";
import { normalizeName } from "./symbols.js";
import { isIntegerVariableName } from "./variables.js";
import { builtinFunctions } from "./functions.js";
import { canonicalTestRuntimeSetterName, replaceTestRuntimeFunctionCalls, setterStorageName } from "./test-runtime.js";
import { createTestRandomRuntime } from "./test-random.js";
import {
  capturedPrintExpression,
  captureTestColor,
  lowerAssertBoolean,
  lowerAssertColor,
  lowerAssertComparison,
  lowerAssertPrint,
  lowerAssertPrintAt,
  lowerTestRunner,
  testCellBackgroundColorName,
  testCellTextColorName,
  testOutputName,
  testPrintAtColumnName,
  testPrintAtOutputName,
  testPrintAtRowName,
  testScreenBackgroundColorName,
  testScreenBorderColorName,
  testScreenTextColorName
} from "./test-runner-lowering.js";

export interface LoweredProgram {
  readonly instructions: readonly Instruction[];
  readonly labels: ReadonlyMap<string, LabelDefinition>;
  readonly penColors?: Program["penColors"];
}

export interface LabelDefinition {
  readonly name: string;
  readonly index: number;
  readonly location: SourceLocation;
  readonly internal: boolean;
}

export type Instruction =
  | LabelInstruction
  | RemInstruction
  | ClsInstruction
  | BorderColorInstruction
  | TextColorInstruction
  | ScreenBackgroundColorInstruction
  | CellTextColorInstruction
  | CellBackgroundColorInstruction
  | SuppressScrollPromptInstruction
  | ProgramModeInstruction
  | PaperInstruction
  | PrintInstruction
  | InverseTextInstruction
  | SetPositionInstruction
  | SetColumnInstruction
  | BeepInstruction
  | OpenDeviceInstruction
  | PrintDeviceInstruction
  | CloseDeviceInstruction
  | CheckDeviceInstruction
  | TrapInstruction
  | WaitRs232TransmitInstruction
  | CheckC64Rs232Instruction
  | DataInstruction
  | ReadInstruction
  | InputInstruction
  | FileInstruction
  | DeleteFileInstruction
  | DeleteDataFileInstruction
  | CheckDataFileInstruction
  | ReadDataFileStatusInstruction
  | OpenDataFileInstruction
  | WriteDataFileInstruction
  | ReadDataFileInstruction
  | CloseDataFileInstruction
  | NativeArrayFileInstruction
  | RestoreInstruction
  | DimArrayInstruction
  | LetInstruction
  | MultiLetInstruction
  | ArrayLetInstruction
  | ReadKeyInstruction
  | RandomizeInstruction
  | GotoInstruction
  | GosubInstruction
  | ReturnInstruction
  | EndInstruction
  | ForInstruction
  | NextInstruction
  | IfGotoInstruction
  | IfGosubInstruction
  | IfThenInstruction
  | OnGotoInstruction
  | OnGosubInstruction
  | PositionInstruction
  | GraphicsModeInstruction
  | SetColorInstruction
  | PokeInstruction
  | PortOutInstruction
  | PrintChrInstruction
  | VduInstruction
  | DimStringInstruction
  | SysInstruction;

export interface LabelInstruction {
  readonly kind: "label";
  readonly name: string;
  readonly internal: boolean;
  readonly location: SourceLocation;
}

export interface BeepInstruction {
  readonly kind: "beep";
  readonly duration: Expression;
  readonly pitch: Expression;
  readonly location: SourceLocation;
}

/** C64 target-only check for a KERNAL RS-232 call. */
export interface CheckC64Rs232Instruction {
  readonly kind: "check-c64-rs232";
  readonly location: SourceLocation;
}

export interface RemInstruction {
  readonly kind: "rem";
  readonly text: string;
  readonly sourceComment?: boolean;
  readonly location: SourceLocation;
}

export interface ClsInstruction {
  readonly kind: "cls";
  readonly color?: Extract<Expression, { kind: "color" }>;
  readonly location: SourceLocation;
}

export interface BorderColorInstruction {
  readonly kind: "border-color";
  readonly color: Extract<Expression, { kind: "color" }>;
  readonly location: SourceLocation;
}

export interface TextColorInstruction {
  readonly kind: "text-color";
  readonly color: Extract<Expression, { kind: "color" }>;
  readonly location: SourceLocation;
}

export interface ScreenBackgroundColorInstruction {
  readonly kind: "screen-background-color";
  readonly color: Extract<Expression, { kind: "color" }>;
  readonly location: SourceLocation;
}

export interface CellTextColorInstruction {
  readonly kind: "cell-text-color";
  readonly cpcPen?: number;
  readonly color: Extract<Expression, { kind: "color" }>;
  readonly location: SourceLocation;
}

export interface CellBackgroundColorInstruction {
  readonly kind: "cell-background-color";
  readonly cpcPen?: number;
  readonly color: Extract<Expression, { kind: "color" }>;
  readonly location: SourceLocation;
}

export interface SuppressScrollPromptInstruction {
  readonly kind: "suppress-scroll-prompt";
  readonly location: SourceLocation;
}

export interface ProgramModeInstruction {
  readonly kind: "program-mode";
  readonly location: SourceLocation;
}

export interface PaperInstruction {
  readonly kind: "paper";
  readonly color: Extract<Expression, { kind: "color" }>;
  readonly location: SourceLocation;
}

export interface PrintInstruction {
  readonly kind: "print";
  readonly inverted?: boolean;
  /** Target-lowering markers for stream-oriented inverse control bytes. */
  readonly inverseStart?: boolean;
  readonly inverseEnd?: boolean;
  readonly items: readonly Expression[];
  readonly trailingSemicolon: boolean;
  /** Target lowering may mark positioned text for direct screen-device output. */
  readonly screenOutput?: boolean;
  readonly at?: {
    readonly row: Expression;
    readonly column: Expression;
  };
  readonly location: SourceLocation;
}

export interface InverseTextInstruction {
  readonly kind: "inverse-text";
  readonly enabled: boolean;
  readonly storage?: string;
  readonly location: SourceLocation;
}

export interface SetColumnInstruction {
  readonly kind: "set-column";
  readonly column: Expression;
  readonly location: SourceLocation;
}

export interface SetPositionInstruction {
  readonly kind: "set-position";
  readonly row: Expression;
  readonly column: Expression;
  readonly location: SourceLocation;
}

export interface OpenDeviceInstruction {
  readonly kind: "open-device";
  readonly handle: string;
  readonly device: DeviceKind;
  readonly location: SourceLocation;
}

export interface PrintDeviceInstruction {
  readonly kind: "print-device";
  readonly handle: string;
  readonly items: readonly Expression[];
  readonly trailingSemicolon: boolean;
  /** Target-lowering storage used when a device needs byte-wise text output. */
  readonly textBufferName?: string;
  /** Target-lowering loop storage used when a device needs byte-wise text output. */
  readonly textIndexName?: string;
  readonly location: SourceLocation;
}

export interface CloseDeviceInstruction {
  readonly kind: "close-device";
  readonly handle: string;
  readonly location: SourceLocation;
}

export interface CheckDeviceInstruction {
  readonly kind: "check-device";
  readonly name: string;
  readonly device: DeviceKind;
  readonly sourceName?: string;
  readonly location: SourceLocation;
}

export interface TrapInstruction {
  readonly kind: "trap";
  readonly label?: string;
  readonly location: SourceLocation;
}

export interface WaitRs232TransmitInstruction {
  readonly kind: "wait-rs232-transmit";
  readonly location: SourceLocation;
}

export interface DataInstruction {
  readonly kind: "data";
  readonly values: readonly Expression[];
  readonly location: SourceLocation;
}

export interface ReadInstruction {
  readonly kind: "read";
  readonly targets: readonly string[];
  readonly location: SourceLocation;
}

export interface InputInstruction {
  readonly kind: "input";
  readonly targets: readonly string[];
  readonly location: SourceLocation;
}

export interface FileInstruction {
  readonly kind: "save-file" | "load-file";
  readonly filename: string;
  readonly arrays: readonly FileArray[];
  readonly location: SourceLocation;
}

export interface DeleteFileInstruction {
  readonly kind: "delete-file";
  readonly filename: string;
  readonly location: SourceLocation;
}

export interface DeleteDataFileInstruction {
  readonly kind: "delete-data-file";
  readonly filename: string;
  readonly location: SourceLocation;
}

export interface CheckDataFileInstruction {
  readonly kind: "check-data-file";
  readonly name: string;
  readonly filename: string;
  readonly errorCodeName: string;
  readonly errorMessageName: string;
  readonly trackName: string;
  readonly sectorName: string;
  readonly sourceName?: string;
  readonly location: SourceLocation;
}

/** C64 target detail used while probing the drive command channel. */
export interface ReadDataFileStatusInstruction {
  readonly kind: "read-data-file-status";
  readonly errorCodeName: string;
  readonly errorMessageName: string;
  readonly trackName: string;
  readonly sectorName: string;
  readonly location: SourceLocation;
}

export interface OpenDataFileInstruction {
  readonly kind: "open-data-file";
  readonly mode: "read" | "write";
  readonly filename: string;
  readonly storage: FileStorage;
  readonly location: SourceLocation;
}

export interface WriteDataFileInstruction {
  readonly kind: "write-data-file";
  readonly expression: Expression;
  readonly location: SourceLocation;
}

export interface ReadDataFileInstruction {
  readonly kind: "read-data-file";
  readonly target: Expression;
  readonly location: SourceLocation;
}

export interface CloseDataFileInstruction {
  readonly kind: "close-data-file";
  readonly mode?: "read" | "write";
  readonly location: SourceLocation;
}

export interface NativeArrayFileInstruction {
  readonly kind: "save-native-array" | "load-native-array";
  readonly filename: string;
  readonly array: FileArray;
  readonly location: SourceLocation;
}

export interface RestoreInstruction {
  readonly kind: "restore";
  readonly location: SourceLocation;
}

export interface LetInstruction {
  readonly kind: "let";
  readonly name: string;
  readonly expression: Expression;
  readonly sourceName?: string;
  readonly storageType?: "byte";
  readonly location: SourceLocation;
}

export interface MultiLetInstruction {
  readonly kind: "multi-let";
  readonly assignments: readonly {
    readonly name: string;
    readonly expression: Expression;
    readonly location: SourceLocation;
  }[];
  readonly location: SourceLocation;
}

export interface DimArrayInstruction {
  readonly kind: "dim-array";
  readonly name: string;
  readonly dimensions: readonly number[];
  readonly storageType?: "byte";
  /** Target-generated scratch storage may be left at its native initial value. */
  readonly skipByteInitialization?: boolean;
  /** Parent struct array for compiler-generated field storage. */
  readonly structArrayName?: string;
  /** Source field for compiler-generated struct-array storage. */
  readonly structFieldName?: string;
  /** Source fields stored in a packed target-native matrix, in column order. */
  readonly packedStructFields?: readonly string[];
  /** Target-lowering detail: numeric array holding logical string element lengths. */
  readonly logicalLengthArrayName?: string;
  readonly location: SourceLocation;
}

export interface ArrayLetInstruction {
  readonly kind: "array-let";
  readonly name: string;
  readonly indices: readonly Expression[];
  readonly expression: Expression;
  readonly storageType?: "byte";
  readonly location: SourceLocation;
}

export interface ReadKeyInstruction {
  readonly kind: "read-key";
  readonly name: string;
  readonly location: SourceLocation;
}

export interface RandomizeInstruction {
  readonly kind: "randomize";
  readonly seed?: Expression;
  readonly location: SourceLocation;
}

export interface GotoInstruction {
  readonly kind: "goto";
  readonly label: string;
  readonly location: SourceLocation;
}

export interface GosubInstruction {
  readonly kind: "gosub";
  readonly label: string;
  readonly location: SourceLocation;
}

export interface ReturnInstruction {
  readonly kind: "return";
  readonly location: SourceLocation;
}

export interface EndInstruction {
  readonly kind: "end";
  readonly location: SourceLocation;
}

export interface ForInstruction {
  readonly kind: "for";
  readonly variable: string;
  readonly start: Expression;
  readonly limit: Expression;
  readonly step?: Expression;
  readonly location: SourceLocation;
}

export interface NextInstruction {
  readonly kind: "next";
  readonly variable: string;
  readonly location: SourceLocation;
}

export interface IfGotoInstruction {
  readonly kind: "if-goto";
  readonly condition: Expression;
  readonly label: string;
  readonly location: SourceLocation;
}

export interface IfGosubInstruction {
  readonly kind: "if-gosub";
  readonly condition: Expression;
  readonly label: string;
  readonly location: SourceLocation;
}

export interface IfThenInstruction {
  readonly kind: "if-then";
  readonly condition: Expression;
  readonly body: readonly Instruction[];
  /** Internal label removed when this conditional body was fused. */
  readonly originalSkipLabel: string;
  readonly location: SourceLocation;
}

export interface OnGotoInstruction {
  readonly kind: "on-goto";
  /** One-based dispatch index, matching native ON ... GOTO semantics. */
  readonly expression: Expression;
  readonly labels: readonly string[];
  /** Branch used when the native target rejects or cannot dispatch the index. */
  readonly fallbackLabel: string;
  readonly location: SourceLocation;
}

export interface OnGosubInstruction {
  readonly kind: "on-gosub";
  /** One-based dispatch index, matching native ON ... GOSUB semantics. */
  readonly expression: Expression;
  readonly labels: readonly string[];
  /** Branch used when the native target rejects or cannot dispatch the index. */
  readonly fallbackLabel: string;
  readonly location: SourceLocation;
}

export interface PositionInstruction {
  readonly kind: "position";
  readonly row: Expression;
  readonly column: Expression;
  readonly location: SourceLocation;
}

export interface GraphicsModeInstruction {
  readonly kind: "graphics-mode";
  readonly mode: number;
  readonly cpcInks?: readonly number[];
  readonly location: SourceLocation;
}

export interface SetColorInstruction {
  readonly kind: "setcolor";
  readonly register: number;
  readonly hue: number;
  readonly luminance: number;
  readonly location: SourceLocation;
}

export interface PokeInstruction {
  readonly kind: "poke";
  readonly address: number | Expression;
  readonly value: Expression;
  readonly location: SourceLocation;
}

/** Target-generated output to a machine I/O port. */
export interface PortOutInstruction {
  readonly kind: "port-out";
  readonly port: number;
  readonly value: Expression;
  readonly location: SourceLocation;
}

export interface PrintChrInstruction {
  readonly kind: "print-chr";
  readonly code: number;
  readonly trailingSemicolon: boolean;
  readonly location: SourceLocation;
}

/** Target-level VDU byte/word stream used by BBC-style backends. */
export interface VduInstruction {
  readonly kind: "vdu";
  readonly items: readonly {
    readonly expression: Expression;
    readonly word: boolean;
  }[];
  readonly location: SourceLocation;
}

export interface DimStringInstruction {
  readonly kind: "dim-string";
  readonly name: string;
  readonly length: number;
  /** KC 85 target-generated request for the shared BASIC string heap. */
  readonly kc85StringSpace?: boolean;
  readonly location: SourceLocation;
}

export interface SysInstruction {
  readonly kind: "sys";
  readonly address: number;
  readonly location: SourceLocation;
}

export interface LowerOptions {
  readonly testMode?: boolean;
  readonly testScreenOutput?: boolean;
  readonly testPrinterOutput?: boolean;
  readonly testOutputDevice?: DeviceKind;
  readonly testRunnerUppercaseNames?: boolean;
  readonly reservedNames?: ReadonlySet<string>;
  readonly sourceNames?: ReadonlySet<string>;
}

export function lowerProgram(program: Program, options: LowerOptions = {}): LoweredProgram {
  const dataStatements: Extract<Statement, { kind: "data" }>[] = [];
  const statements = extractDataStatements(program.statements, dataStatements);
  const userLabels = collectUserLabels(statements);
  const generator = internalLabelGenerator(userLabels);
  const functions = collectFunctionImplementations(statements);
  const inlineFunctions = collectInlineFunctionImplementations(statements);
  const testRandom = options.testMode ? createTestRandomRuntime(statements, generator) : undefined;
  const reservedBeepNames = new Set(options.reservedNames ?? []);
  const allocateBeepName = (stem: string): string => {
    let candidate = stem;
    let suffix = 1;
    while (reservedBeepNames.has(candidate.toLowerCase())) candidate = `${stem}${suffix++}`;
    reservedBeepNames.add(candidate.toLowerCase());
    return candidate;
  };
  const beepState = { duration: allocateBeepName("MBBDUR"), pitch: allocateBeepName("MBBPIT"), present: allocateBeepName("MBBSET") };
  const context: FunctionCallLoweringContext = {
    functions,
    inlineFunctions,
    nextTempId: 1,
    beepState,
    reservedNames: options.reservedNames,
    ...(options.testMode ? { transformExpandedExpression: replaceTestRuntimeFunctionCalls } : {}),
    ...(testRandom ? {
      expandBuiltinFunctionCall: (expression: Extract<Expression, { kind: "function-call" }>, targetInstructions: Instruction[]) => testRandom.expandCall(expression, targetInstructions, context),
      setRandomSequence: testRandom.setSequence
    } : {}),
    expandInlineFunctionCall: (definition, args, destinationName, targetInstructions) =>
      expandInlineFunctionCall(definition, args, destinationName, targetInstructions, generator, context, options)
  };
  const instructions: Instruction[] = [];

  const mainStatements = statements.filter((statement) => statement.kind !== "function" && statement.kind !== "test" && statement.kind !== "globals");
  const functionStatements = statements.filter((statement): statement is Extract<Statement, { kind: "function" }> => statement.kind === "function" && !statement.inline);
  const testStatements = statements.filter((statement): statement is Extract<Statement, { kind: "test" }> => statement.kind === "test");
  const globalsStatements = statements.filter((statement): statement is Extract<Statement, { kind: "globals" }> => statement.kind === "globals");
  const mainLayout = partitionTopLevelStatementsForInitialization(mainStatements);
  const multiModule = (program.sourceFiles?.length ?? 0) > 1;
  const hotModules = new Set(statements.filter((statement) => statement.kind === "hot-module").map((statement) => statement.location.filename));
  let functionsEmitted = false;

  if (options.testMode) {
    const globalsByModule = new Map<string, typeof globalsStatements>();
    for (const statement of globalsStatements) {
      const moduleGlobals = globalsByModule.get(statement.location.filename) ?? [];
      moduleGlobals.push(statement);
      globalsByModule.set(statement.location.filename, moduleGlobals);
    }
    instructions.push(...(testRandom?.initialization ?? []));
    lowerStatements([...mainLayout.declarations, ...mainLayout.initializers], instructions, generator, context, undefined, { suppressBeep: true });
    lowerTestRunner(testStatements, instructions, generator, {
      printerOutput: options.testPrinterOutput === true,
      outputDevice: options.testOutputDevice ?? "printer",
      uppercaseNames: options.testRunnerUppercaseNames === true,
      globalResetInstructions: (test) => {
        const resets: Instruction[] = [];
        for (const statement of globalsByModule.get(test.location.filename) ?? []) {
          lowerStatements(statement.body, resets, generator, context, undefined, { suppressBeep: true });
        }
        return resets;
      },
      beepState,
      runtimeResetInstructions: testRandom?.reset
    });
  } else if (!multiModule) {
    lowerStatements([...mainLayout.declarations, ...mainLayout.initializers, ...mainLayout.body], instructions, generator, context);
  } else {
    const moduleOrder = orderedModuleFiles(program, statements);
    const layoutOrder = [...moduleOrder.filter((filename) => hotModules.has(filename)), ...moduleOrder.filter((filename) => !hotModules.has(filename))];
    const layoutChanged = layoutOrder.some((filename, index) => filename !== moduleOrder[index]);
    const entryFilename = moduleOrder[0];
    const runtimeByModule = new Map<string, Instruction[]>();
    const initializationByModule = new Map<string, Instruction[]>();
    for (const filename of moduleOrder) {
      const runtime: Instruction[] = [];
      lowerStatements(mainLayout.body.filter((statement) => statement.location.filename === filename), runtime, generator, context);
      runtimeByModule.set(filename, runtime);

      const moduleInitialization = [...mainLayout.declarations, ...mainLayout.initializers]
        .filter((statement) => statement.location.filename === filename);
      if (moduleInitialization.length === 0) {
        continue;
      }
      const lowered: Instruction[] = [];
      lowerStatements(moduleInitialization, lowered, generator, context);
      if (lowered.length > 0) {
        initializationByModule.set(filename, lowered);
      }
    }

    const entryLocation = runtimeByModule.get(entryFilename)?.[0]?.location ??
      initializationByModule.values().next().value?.[0]?.location ??
      functionStatements[0]?.location ?? dataStatements[0]?.location ??
      { filename: program.sourceFiles?.[0] ?? "<program>", line: 1, column: 1 };
    const initializationLabels = new Map<string, string>();
    for (const filename of moduleOrder) {
      if (!initializationByModule.has(filename)) {
        continue;
      }
      const label = generator();
      initializationLabels.set(filename, label);
      instructions.push({ kind: "gosub", label, location: entryLocation });
    }

    const runtimeModuleIndexes = moduleOrder
      .map((filename, index) => ({ filename, index }))
      .filter(({ index, filename }) => index === 0 || runtimeByModule.get(filename)?.some((instruction) => instruction.kind !== "rem" || !instruction.sourceComment));
    const runtimeLabels = new Map<string, string>();
    const runtimeRoutes = new Map<string, string>();
    let endLabel: string | undefined;
    if (layoutChanged) {
      for (const { filename } of runtimeModuleIndexes) runtimeLabels.set(filename, generator());
      endLabel = generator();
      for (const [index, current] of runtimeModuleIndexes.entries()) {
        const next = runtimeModuleIndexes[index + 1];
        runtimeRoutes.set(current.filename, next ? runtimeLabels.get(next.filename)! : endLabel);
      }
      if (layoutOrder[0] !== entryFilename) {
        instructions.push({ kind: "goto", label: runtimeLabels.get(entryFilename)!, location: entryLocation });
      }
    } else {
      for (const [runtimeIndex, current] of runtimeModuleIndexes.entries()) {
        const next = runtimeModuleIndexes[runtimeIndex + 1];
        const sectionEnd = next?.index ?? moduleOrder.length;
        const mustSkipPrivateSections = moduleOrder.slice(current.index, sectionEnd).some((filename) =>
          initializationByModule.has(filename) || functionStatements.some((statement) => statement.location.filename === filename)
        );
        if (!mustSkipPrivateSections) {
          continue;
        }
        if (next) {
          const label = runtimeLabels.get(next.filename) ?? generator();
          runtimeLabels.set(next.filename, label);
          runtimeRoutes.set(current.filename, label);
        } else {
          endLabel ??= generator();
          runtimeRoutes.set(current.filename, endLabel);
        }
      }
    }

    for (const filename of layoutOrder) {
      const runtimeLabel = runtimeLabels.get(filename);
      if (runtimeLabel) {
        instructions.push({ kind: "label", name: runtimeLabel, internal: true, location: runtimeByModule.get(filename)?.[0]?.location ?? entryLocation });
      }
      instructions.push(...(runtimeByModule.get(filename) ?? []));

      const runtimeRoute = runtimeRoutes.get(filename);
      if (runtimeRoute) {
        instructions.push({
          kind: "goto",
          label: runtimeRoute,
          location: runtimeByModule.get(filename)?.at(-1)?.location ?? entryLocation
        });
      }

      const initializationLabel = initializationLabels.get(filename);
      const moduleInitialization = initializationByModule.get(filename);
      if (initializationLabel && moduleInitialization) {
        instructions.push({ kind: "label", name: initializationLabel, internal: true, location: moduleInitialization[0].location });
        instructions.push(...moduleInitialization);
        instructions.push({ kind: "return", location: moduleInitialization.at(-1)!.location });
      }
      for (const statement of functionStatements.filter((candidate) => candidate.location.filename === filename)) {
        lowerFunctionStatement(statement, instructions, generator, context, false, false);
      }
    }
    functionsEmitted = true;
    if (endLabel) {
      const lastLocation = instructions.at(-1)?.location ?? entryLocation;
      instructions.push({ kind: "label", name: endLabel, internal: true, location: lastLocation });
    }
  }

  if (testStatements.length > 0) {
    for (const statement of testStatements) {
      if (!statement.implementation) {
        throw new DiagnosticError(statement.location, `Internal error: TEST ${statement.name} was not analyzed before lowering.`);
      }
      instructions.push({ kind: "label", name: statement.implementation.entryLabel, internal: true, location: statement.location });
      lowerStatements(statement.body, instructions, generator, context, statement.implementation, {
        testMode: true,
        currentTestName: statement.name,
        capturePrints: true,
        emitTestScreenOutput: options.testScreenOutput === true
      });
      if (instructions[instructions.length - 1]?.kind !== "return") {
        instructions.push({ kind: "return", location: statement.location });
      }
    }
  }

  if (!functionsEmitted && functionStatements.length > 0) {
    const endLabel = generator();
    if (!options.testMode) {
      instructions.push({ kind: "goto", label: endLabel, location: functionStatements[0].location });
    }
    const orderedFunctions = hotModules.size > 0 && options.testMode
      ? [...functionStatements.filter((statement) => hotModules.has(statement.location.filename)), ...functionStatements.filter((statement) => !hotModules.has(statement.location.filename))]
      : functionStatements;
    for (const statement of orderedFunctions) {
      lowerFunctionStatement(statement, instructions, generator, context, options.testMode === true, options.testScreenOutput === true);
    }
    if (!options.testMode) {
      instructions.push({ kind: "label", name: endLabel, internal: true, location: functionStatements[0].location });
    }
  }

  instructions.push(...(testRandom?.helper ?? []));
  lowerStatements(dataStatements, instructions, generator, context);

  const labels = buildLabelMap(instructions);
  validateReferences(instructions, labels);

  return { instructions, labels, ...(program.penColors ? { penColors: program.penColors } : {}) };
}

function lowerFunctionStatement(
  statement: Extract<Statement, { kind: "function" }>,
  instructions: Instruction[],
  nextInternalLabel: () => string,
  context: FunctionCallLoweringContext,
  testMode: boolean,
  testScreenOutput: boolean
): void {
  if (!statement.implementation) {
    throw new DiagnosticError(statement.location, `Internal error: FUNCTION ${statement.name} was not analyzed before lowering.`);
  }
  instructions.push({ kind: "label", name: statement.implementation.entryLabel, internal: true, location: statement.location });
  lowerStatements(statement.body, instructions, nextInternalLabel, context, statement.implementation, {
    testMode,
    capturePrints: testMode,
    emitTestScreenOutput: testMode && testScreenOutput
  });
  if (instructions[instructions.length - 1]?.kind !== "return") {
    instructions.push({ kind: "return", location: statement.location });
  }
}

function orderedModuleFiles(program: Program, statements: readonly Statement[]): readonly string[] {
  const files = [...(program.sourceFiles ?? [])];
  const seen = new Set(files);
  for (const statement of statements) {
    if (!seen.has(statement.location.filename)) {
      seen.add(statement.location.filename);
      files.push(statement.location.filename);
    }
  }
  return files;
}

function extractDataStatements(
  statements: readonly Statement[],
  dataStatements: Extract<Statement, { kind: "data" }>[]
): readonly Statement[] {
  const result: Statement[] = [];
  for (const statement of statements) {
    if (statement.kind === "data") {
      dataStatements.push(statement);
    } else if (statement.kind === "if") {
      result.push({
        ...statement,
        thenBranch: extractDataStatements(statement.thenBranch, dataStatements),
        elseBranch: extractDataStatements(statement.elseBranch, dataStatements)
      });
    } else if (statement.kind === "function" || statement.kind === "test" || statement.kind === "globals" ||
               statement.kind === "for" || statement.kind === "while" || statement.kind === "repeat-until") {
      result.push({ ...statement, body: extractDataStatements(statement.body, dataStatements) });
    } else {
      result.push(statement);
    }
  }
  return result;
}

interface TopLevelStatementLayout {
  readonly declarations: readonly Statement[];
  readonly initializers: readonly Statement[];
  readonly body: readonly Statement[];
}

function partitionTopLevelStatementsForInitialization(statements: readonly Statement[]): TopLevelStatementLayout {
  const filesWithRuntimeBody = collectFilesWithRuntimeBody(statements);
  const declarations: Statement[] = [];
  const initializers: Statement[] = [];
  const body: Statement[] = [];

  for (const statement of statements) {
    if (isTopLevelStorageDeclaration(statement)) {
      declarations.push(statement);
    } else if (isTopLevelInitializer(statement) && !filesWithRuntimeBody.has(statement.location.filename)) {
      initializers.push(statement);
    } else {
      body.push(statement);
    }
  }

  return { declarations, initializers, body };
}

function collectFilesWithRuntimeBody(statements: readonly Statement[]): ReadonlySet<string> {
  const files = new Set<string>();
  for (const statement of statements) {
    if (!isTopLevelDeclarationOrInitializer(statement)) {
      files.add(statement.location.filename);
    }
  }
  return files;
}

function isTopLevelDeclarationOrInitializer(statement: Statement): boolean {
  return isTopLevelStorageDeclaration(statement) || isTopLevelInitializer(statement) || isTopLevelCompileTimeDeclaration(statement);
}

function isTopLevelStorageDeclaration(statement: Statement): boolean {
  return statement.kind === "dim";
}

function isTopLevelInitializer(statement: Statement): boolean {
  return statement.kind === "let" || statement.kind === "array-let";
}

function isTopLevelCompileTimeDeclaration(statement: Statement): boolean {
  return statement.kind === "comment" || statement.kind === "hot-module" || statement.kind === "const" || statement.kind === "enum" || statement.kind === "struct" || statement.kind === "local";
}

function splitSourceComment(text: string): readonly string[] {
  const maxLength = 60;
  if (text.length <= maxLength) {
    return [text];
  }

  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxLength) {
    let splitAt = remaining.lastIndexOf(" ", maxLength);
    if (splitAt <= 0) {
      splitAt = maxLength;
    }
    chunks.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  chunks.push(remaining);
  return chunks;
}

interface LowerStatementOptions {
  readonly testMode?: boolean;
  readonly suppressBeep?: boolean;
  readonly currentTestName?: string;
  readonly capturePrints?: boolean;
  readonly emitTestScreenOutput?: boolean;
  readonly loopControls?: readonly LoopControl[];
}

interface LoopControl {
  readonly continueLabel: string;
  readonly exitLabel: string;
}

function lowerStatements(
  statements: readonly Statement[],
  instructions: Instruction[],
  nextInternalLabel: () => string,
  context: FunctionCallLoweringContext,
  currentFunction?: FunctionImplementation,
  options: LowerStatementOptions = {}
): void {
  for (let statementIndex = 0; statementIndex < statements.length; statementIndex += 1) {
    const dispatch = terminalDispatchAt(statements, statementIndex);
    if (dispatch && statementsAlwaysTransfer(statements.slice(statementIndex + dispatch.count))) {
      const caseLabels = dispatch.cases.map(() => nextInternalLabel());
      const defaultLabel = nextInternalLabel();
      const labelsByValue = new Map(dispatch.cases.map((entry, index) => [entry.value, caseLabels[index]]));
      const dispatchLabels: string[] = [];
      for (let value = dispatch.minimum; value <= dispatch.maximum; value += 1) {
        dispatchLabels.push(labelsByValue.get(value) ?? defaultLabel);
      }
      instructions.push({
        kind: "on-goto",
        expression: oneBasedDispatchExpression(dispatch),
        labels: dispatchLabels,
        fallbackLabel: defaultLabel,
        location: statements[statementIndex].location
      });
      instructions.push({ kind: "label", name: defaultLabel, internal: true, location: statements[statementIndex].location });
      lowerStatements(statements.slice(statementIndex + dispatch.count), instructions, nextInternalLabel, context, currentFunction, options);
      dispatch.cases.forEach((entry, index) => {
        instructions.push({ kind: "label", name: caseLabels[index], internal: true, location: entry.statement.location });
        lowerStatements(entry.statement.thenBranch, instructions, nextInternalLabel, context, currentFunction, options);
      });
      return;
    }

    const callDispatch = callDispatchAt(statements, statementIndex);
    if (callDispatch) {
      const caseLabels = callDispatch.cases.map(() => nextInternalLabel());
      const defaultLabel = nextInternalLabel();
      const continuationLabel = nextInternalLabel();
      const labelsByValue = new Map(callDispatch.cases.map((entry, index) => [entry.value, caseLabels[index]]));
      const dispatchLabels: string[] = [];
      for (let value = callDispatch.minimum; value <= callDispatch.maximum; value += 1) {
        dispatchLabels.push(labelsByValue.get(value) ?? defaultLabel);
      }

      instructions.push({
        kind: "on-gosub",
        expression: oneBasedDispatchExpression(callDispatch),
        labels: dispatchLabels,
        fallbackLabel: defaultLabel,
        location: statements[statementIndex].location
      });
      instructions.push({ kind: "goto", label: continuationLabel, location: statements[statementIndex].location });
      instructions.push({ kind: "label", name: defaultLabel, internal: true, location: statements[statementIndex].location });
      instructions.push({ kind: "return", location: statements[statementIndex].location });
      callDispatch.cases.forEach((entry, index) => {
        instructions.push({ kind: "label", name: caseLabels[index], internal: true, location: entry.statement.location });
        lowerStatements(entry.statement.thenBranch, instructions, nextInternalLabel, context, currentFunction, options);
        instructions.push({ kind: "return", location: entry.statement.location });
      });
      instructions.push({ kind: "label", name: continuationLabel, internal: true, location: statements[statementIndex].location });
      statementIndex += callDispatch.count - 1;
      continue;
    }

    const statement = statements[statementIndex];
    switch (statement.kind) {
      case "comment":
        for (const text of splitSourceComment(statement.text)) {
          instructions.push({ kind: "rem", text, sourceComment: true, location: statement.location });
        }
        break;
      case "const":
      case "hot-module":
      case "local":
      case "enum":
      case "function":
      case "test":
      case "globals":
        break;
      case "struct":
        break;
      case "save-file":
      case "load-file":
        if (!statement.arrays) throw new DiagnosticError(statement.location, "Internal error: unresolved file target.");
        instructions.push({ kind: statement.kind, filename: statement.filename, arrays: statement.arrays, location: statement.location });
        break;
      case "delete-file":
        instructions.push(statement);
        break;
      case "dim":
        instructions.push({
          kind: "dim-array",
          name: statement.name,
          ...(statement.structArrayName ? { structArrayName: statement.structArrayName } : {}),
          ...(statement.structFieldName ? { structFieldName: statement.structFieldName } : {}),
          ...(statement.storageType ? { storageType: statement.storageType } : {}),
          dimensions: statement.dimensions.map((dimension) => {
            if (dimension.kind !== "number") {
              throw new DiagnosticError(dimension.location, "Internal error: array dimensions must be resolved before lowering.");
            }
            return dimension.value;
          }),
          location: statement.location
        });
        break;
      case "cls":
        if (options.capturePrints && statement.color) {
          instructions.push({
            kind: "let",
            name: testScreenBackgroundColorName,
            expression: numberExpression(colorNumber(statement.color as Extract<Expression, { kind: "color" }>), statement.location),
            location: statement.location
          });
        }
        if (options.capturePrints && !options.emitTestScreenOutput) {
          break;
        }
        instructions.push({
          kind: "cls",
          ...(statement.color ? { color: statement.color as Extract<Expression, { kind: "color" }> } : {}),
          location: statement.location
        });
        break;
      case "border-color":
        if (options.capturePrints) {
          captureTestColor(instructions, testScreenBorderColorName, statement.color as Extract<Expression, { kind: "color" }>, statement.location);
          if (!options.emitTestScreenOutput) break;
        }
        instructions.push({
          kind: "border-color",
          color: statement.color as Extract<Expression, { kind: "color" }>,
          location: statement.location
        });
        break;
      case "text-color":
        if (options.capturePrints) {
          captureTestColor(instructions, testScreenTextColorName, statement.color as Extract<Expression, { kind: "color" }>, statement.location);
          if (!options.emitTestScreenOutput) break;
        }
        instructions.push({
          kind: "text-color",
          color: statement.color as Extract<Expression, { kind: "color" }>,
          location: statement.location
        });
        break;
      case "screen-background-color":
        if (options.capturePrints) {
          captureTestColor(instructions, testScreenBackgroundColorName, statement.color as Extract<Expression, { kind: "color" }>, statement.location);
          if (!options.emitTestScreenOutput) break;
        }
        instructions.push({
          kind: "screen-background-color",
          color: statement.color as Extract<Expression, { kind: "color" }>,
          location: statement.location
        });
        break;
      case "cell-text-color":
        if (options.capturePrints) {
          captureTestColor(instructions, testCellTextColorName, statement.color as Extract<Expression, { kind: "color" }>, statement.location);
          if (!options.emitTestScreenOutput) break;
        }
        instructions.push({
          kind: "cell-text-color",
          color: statement.color as Extract<Expression, { kind: "color" }>,
          location: statement.location
        });
        break;
      case "cell-background-color":
        if (options.capturePrints) {
          captureTestColor(instructions, testCellBackgroundColorName, statement.color as Extract<Expression, { kind: "color" }>, statement.location);
          if (!options.emitTestScreenOutput) break;
        }
        instructions.push({
          kind: "cell-background-color",
          color: statement.color as Extract<Expression, { kind: "color" }>,
          location: statement.location
        });
        break;
      case "suppress-scroll-prompt":
        if (!options.capturePrints || options.emitTestScreenOutput) {
          instructions.push({ kind: "suppress-scroll-prompt", location: statement.location });
        }
        break;
      case "program-mode":
        instructions.push({ kind: "program-mode", location: statement.location });
        break;
      case "label":
        instructions.push({ kind: "label", name: statement.name, internal: false, location: statement.location });
        break;
      case "print":
        {
          const at = statement.at
            ? {
                row: lowerExpression(statement.at.row, instructions, context, options),
                column: lowerExpression(statement.at.column, instructions, context, options)
              }
            : undefined;
          const items = statement.items.map((item) => lowerExpression(item, instructions, context, options));
          if (options.capturePrints && at) {
            instructions.push({ kind: "let", name: testPrintAtRowName, expression: at.row, location: statement.location });
            instructions.push({ kind: "let", name: testPrintAtColumnName, expression: at.column, location: statement.location });
            instructions.push({
              kind: "let",
              name: testPrintAtOutputName,
              expression: capturedPrintExpression(items, statement.location),
              location: statement.location
            });
          } else if (options.capturePrints) {
            instructions.push({
              kind: "let",
              name: testOutputName,
              expression: capturedPrintExpression(items, statement.location),
              location: statement.location
            });
          }
          if (options.capturePrints && !options.emitTestScreenOutput) {
            break;
          }
          const groups = statement.layoutOutput ? splitTextItems(items) : [items];
          groups.forEach((group, index) => instructions.push({
            kind: "print",
            ...(statement.inverted ? { inverted: true } : {}),
            items: group,
            trailingSemicolon: index < groups.length - 1 || statement.trailingSemicolon,
            ...(at ? { at } : {}),
            location: statement.location
          }));
        }
        break;
      case "set-position":
        if (!options.capturePrints || options.emitTestScreenOutput) {
          instructions.push({
            kind: "set-position",
            row: lowerExpression(statement.row, instructions, context, options),
            column: lowerExpression(statement.column, instructions, context, options),
            location: statement.location
          });
        }
        break;
      case "set-column":
        instructions.push({
          kind: "set-column",
          column: lowerExpression(statement.column, instructions, context, options),
          location: statement.location
        });
        break;
      case "beep": {
        const duration = lowerExpression(statement.duration, instructions, context, options);
        let savedDuration = duration;
        if (duration.kind !== "number") {
          const durationName = nextTempName(context, "");
          instructions.push({ kind: "let", name: durationName, expression: duration, location: statement.location });
          savedDuration = identifierExpression(durationName, statement.location);
        }
        const pitch = lowerExpression(statement.pitch, instructions, context, options);
        if (options.testMode || options.suppressBeep) {
          const state = context.beepState!;
          instructions.push({ kind: "let", name: state.duration, expression: savedDuration, location: statement.location });
          instructions.push({ kind: "let", name: state.pitch, expression: pitch, location: statement.location });
          instructions.push({ kind: "let", name: state.present, expression: numberExpression(1, statement.location), location: statement.location });
        } else {
          if (savedDuration.kind === "number" && savedDuration.value > 0) {
            instructions.push({ kind: "beep", duration: savedDuration, pitch, location: statement.location });
          } else {
            let savedPitch = pitch;
            if (pitch.kind !== "number") {
              const pitchName = nextTempName(context, "");
              instructions.push({ kind: "let", name: pitchName, expression: pitch, location: statement.location });
              savedPitch = identifierExpression(pitchName, statement.location);
            }
            if (savedDuration.kind !== "number") {
              const done = nextInternalLabel();
              instructions.push({ kind: "if-goto", condition: binaryExpression("<=", savedDuration, numberExpression(0, statement.location), statement.location), label: done, location: statement.location });
              instructions.push({ kind: "beep", duration: savedDuration, pitch: savedPitch, location: statement.location });
              instructions.push({ kind: "label", name: done, internal: true, location: statement.location });
            }
          }
        }
        break;
      }
      case "assert-beep": {
        if (!statement.expected) throw new DiagnosticError(statement.location, "Internal error: ASSERT_BEEP missing duration.");
        const duration = lowerExpression(statement.expected, instructions, context, options);
        const durationName = nextTempName(context, "");
        instructions.push({ kind: "let", name: durationName, expression: duration, location: statement.location });
        const pitch = lowerExpression(statement.actual, instructions, context, options);
        const loc = statement.location;
        const state = context.beepState!;
        const condition = binaryExpression("AND", identifierExpression(state.present, loc), binaryExpression("AND", binaryExpression("=", identifierExpression(durationName, loc), identifierExpression(state.duration, loc), loc), binaryExpression("=", pitch, identifierExpression(state.pitch, loc), loc), loc), loc);
        lowerAssertBoolean(condition, true, options.currentTestName, instructions, nextInternalLabel, context, loc);
        break;
      }
      case "open-device":
        if (!options.capturePrints) {
          instructions.push({ kind: "open-device", handle: statement.handle, device: statement.device, location: statement.location });
        }
        break;
      case "print-device":
        if (!options.capturePrints) {
          instructions.push({
            kind: "print-device",
            handle: statement.handle,
            items: statement.items.map((item) => lowerExpression(item, instructions, context, options)),
            trailingSemicolon: statement.trailingSemicolon,
            location: statement.location
          });
        }
        break;
      case "close-device":
        if (!options.capturePrints) {
          instructions.push({ kind: "close-device", handle: statement.handle, location: statement.location });
        }
        break;
      case "assert-true":
        lowerAssertBoolean(statement.actual, true, options.currentTestName, instructions, nextInternalLabel, context, statement.location);
        break;
      case "assert-false":
        lowerAssertBoolean(statement.actual, false, options.currentTestName, instructions, nextInternalLabel, context, statement.location);
        break;
      case "assert-eq":
      case "assert-ne":
        if (!statement.expected) {
          throw new DiagnosticError(statement.location, "Internal error: ASSERT_EQ/ASSERT_NE missing expected expression.");
        }
        lowerAssertComparison(statement.kind, statement.expected, statement.actual, options.currentTestName, instructions, nextInternalLabel, context, statement.location);
        break;
      case "assert-print":
        lowerAssertPrint(statement.actual, options.currentTestName, instructions, nextInternalLabel, context, statement.location);
        break;
      case "assert-printat":
        if (!statement.row || !statement.column) {
          throw new DiagnosticError(statement.location, "Internal error: ASSERT_PRINTAT missing row or column expression.");
        }
        lowerAssertPrintAt(statement.row, statement.column, statement.actual, options.currentTestName, instructions, nextInternalLabel, context, statement.location);
        break;
      case "assert-screen-border-color":
        lowerAssertColor("ASSERT_SCREEN_BORDER_COLOR", testScreenBorderColorName, statement.actual, options.currentTestName, instructions, nextInternalLabel, statement.location);
        break;
      case "assert-screen-background-color":
        lowerAssertColor("ASSERT_SCREEN_BACKGROUND_COLOR", testScreenBackgroundColorName, statement.actual, options.currentTestName, instructions, nextInternalLabel, statement.location);
        break;
      case "assert-screen-text-color":
        lowerAssertColor("ASSERT_SCREEN_TEXT_COLOR", testScreenTextColorName, statement.actual, options.currentTestName, instructions, nextInternalLabel, statement.location);
        break;
      case "assert-cell-text-color":
        lowerAssertColor("ASSERT_CELL_TEXT_COLOR", testCellTextColorName, statement.actual, options.currentTestName, instructions, nextInternalLabel, statement.location);
        break;
      case "assert-cell-background-color":
        lowerAssertColor("ASSERT_CELL_BACKGROUND_COLOR", testCellBackgroundColorName, statement.actual, options.currentTestName, instructions, nextInternalLabel, statement.location);
        break;
      case "data":
        instructions.push({ kind: "data", values: statement.values, location: statement.location });
        break;
      case "read":
        instructions.push({ kind: "read", targets: statement.targets, location: statement.location });
        break;
      case "input": {
        const targets: string[] = [];
        const assignments: Instruction[] = [];
        for (const target of statement.targets) {
          if (target.kind !== "scalar" || !target.valueType) {
            throw new DiagnosticError(target.location, "Internal error: INPUT targets must be resolved before lowering.");
          }
          if (target.storageType === "byte" || isIntegerVariableName(target.name)) {
            const temporary = nextTempName(context, "");
            targets.push(temporary);
            assignments.push({
              kind: "let",
              name: target.name,
              expression: {
                kind: "function-call",
                name: builtinFunctions.int,
                args: [{ kind: "identifier", name: temporary, valueType: "number", location: target.location }],
                valueType: "number",
                location: target.location
              },
              ...(target.storageType ? { storageType: target.storageType } : {}),
              location: target.location
            });
          } else {
            targets.push(target.name);
          }
        }
        instructions.push({ kind: "input", targets, location: statement.location }, ...assignments);
        break;
      }
      case "restore":
        instructions.push({ kind: "restore", location: statement.location });
        break;
      case "let":
        if (!expandFunctionCallIntoDestination(statement.expression, statement.name, instructions, context, statement.sourceName, statement.storageType)) {
          instructions.push({
            kind: "let",
            name: statement.name,
            expression: lowerExpression(statement.expression, instructions, context, options),
            ...(statement.sourceName ? { sourceName: statement.sourceName } : {}),
            ...(statement.storageType ? { storageType: statement.storageType } : {}),
            location: statement.location
          });
        }
        break;
      case "array-let":
        instructions.push({
          kind: "array-let",
          name: statement.name,
          indices: statement.indices.map((index) => lowerExpression(index, instructions, context, options)),
          expression: lowerExpression(statement.expression, instructions, context, options),
          ...(statement.storageType ? { storageType: statement.storageType } : {}),
          location: statement.location
        });
        break;
      case "struct-field-let":
        throw new DiagnosticError(statement.location, "Internal error: struct field assignments must be resolved before lowering.");
      case "insert-element":
        lowerElementMove(statement, "insert", instructions, nextInternalLabel, context, options);
        break;
      case "remove-element":
        lowerElementMove(statement, "remove", instructions, nextInternalLabel, context, options);
        break;
      case "function-call-statement":
        {
          const setter = canonicalTestRuntimeSetterName(statement.expression.name);
          if (setter) {
            if (setter === builtinFunctions.setRnd) {
              const values = statement.expression.args.map(arg => {
                const expression = lowerExpression(arg, instructions, context, options);
                const name = nextTempName(context, "MBTRNV");
                instructions.push({ kind: "let", name, expression, location: arg.location });
                return { kind: "identifier", name, location: arg.location } as const;
              });
              if (!context.setRandomSequence) throw new Error("Missing test random sequence runtime after semantic analysis.");
              context.setRandomSequence(values, instructions, statement.location);
              break;
            }
            const valueIndex = setter === builtinFunctions.setJoystick ? 1 : 0;
            instructions.push({ kind: "let", name: setterStorageName(setter, statement.expression.args[0]), expression: lowerExpression(statement.expression.args[valueIndex], instructions, context, options), location: statement.location });
            break;
          }
          expandFunctionCallForSideEffect(statement.expression, instructions, context);
        }
        break;
      case "randomize":
        instructions.push({
          kind: "randomize",
          ...(statement.seed ? { seed: lowerExpression(statement.seed, instructions, context, options) } : {}),
          location: statement.location
        });
        break;
      case "goto":
        instructions.push({ kind: "goto", label: statement.label, location: statement.location });
        break;
      case "gosub":
        instructions.push({ kind: "gosub", label: statement.label, location: statement.location });
        break;
      case "return":
        if (currentFunction && statement.expression) {
          if (!expandFunctionCallIntoDestination(statement.expression, currentFunction.returnName, instructions, context)) {
            instructions.push({
              kind: "let",
              name: currentFunction.returnName,
              expression: lowerExpression(statement.expression, instructions, context, options),
              location: statement.location
            });
          }
        }
        instructions.push({ kind: "return", location: statement.location });
        break;
      case "end":
        instructions.push({ kind: "end", location: statement.location });
        break;
      case "for":
        {
          const start = lowerExpression(statement.start, instructions, context, options);
          const limit = lowerExpression(statement.limit, instructions, context, options);
          const step = statement.step ? lowerExpression(statement.step, instructions, context, options) : undefined;
          const staticBehavior = forLoopStaticBehavior(start, limit, step);

          if (staticBehavior === "skips") {
            break;
          }

          const bodyHasExitFor = containsCurrentForControl(statement.body, "exit-for");
          const bodyHasContinueFor = containsCurrentForControl(statement.body, "continue-for");
          const bodyHasForControl = bodyHasExitFor || bodyHasContinueFor;
          const exitLabel = staticBehavior === "unknown" || bodyHasForControl ? nextInternalLabel() : undefined;
          const continueLabel = bodyHasForControl ? nextInternalLabel() : undefined;
          const loopControls = exitLabel && continueLabel ? [...(options.loopControls ?? []), { continueLabel, exitLabel }] : options.loopControls;
          const skipLabel = staticBehavior === "unknown" ? exitLabel : undefined;
          if (skipLabel) {
            instructions.push({ kind: "if-goto", condition: forLoopSkipCondition(start, limit, step, statement.location), label: skipLabel, location: statement.location });
          }

          instructions.push({
          kind: "for",
          variable: statement.variable,
          start,
          limit,
          ...(step ? { step } : {}),
          location: statement.location
        });
          lowerStatements(statement.body, instructions, nextInternalLabel, context, currentFunction, { ...options, loopControls });
          if (continueLabel) {
            instructions.push({ kind: "label", name: continueLabel, internal: true, location: statement.location });
          }
          instructions.push({ kind: "next", variable: statement.variable, location: statement.location });
          if (exitLabel) {
            instructions.push({ kind: "label", name: exitLabel, internal: true, location: statement.location });
          }
        }
        break;
      case "exit-for": {
        const loopControl = options.loopControls?.[options.loopControls.length - 1];
        if (!loopControl) {
          throw new DiagnosticError(statement.location, "Internal error: EXIT FOR missing loop target.");
        }
        instructions.push({ kind: "goto", label: loopControl.exitLabel, location: statement.location });
        break;
      }
      case "continue-for": {
        const loopControl = options.loopControls?.[options.loopControls.length - 1];
        if (!loopControl) {
          throw new DiagnosticError(statement.location, "Internal error: CONTINUE FOR missing loop target.");
        }
        instructions.push({ kind: "goto", label: loopControl.continueLabel, location: statement.location });
        break;
      }
      case "while": {
        const startLabel = nextInternalLabel();
        const endLabel = nextInternalLabel();

        instructions.push({ kind: "label", name: startLabel, internal: true, location: statement.location });
        instructions.push({
          kind: "if-goto",
          condition: invertCondition(expandConditionExpression(statement.condition, instructions, context, options)),
          label: endLabel,
          location: statement.location
        });
        lowerStatements(statement.body, instructions, nextInternalLabel, context, currentFunction, options);
        instructions.push({ kind: "goto", label: startLabel, location: statement.location });
        instructions.push({ kind: "label", name: endLabel, internal: true, location: statement.location });
        break;
      }
      case "repeat-until": {
        const startLabel = nextInternalLabel();
        const endLabel = nextInternalLabel();

        instructions.push({ kind: "label", name: startLabel, internal: true, location: statement.location });
        lowerStatements(statement.body, instructions, nextInternalLabel, context, currentFunction, options);
        instructions.push({
          kind: "if-goto",
          condition: invertCondition(expandConditionExpression(statement.condition, instructions, context, options)),
          label: startLabel,
          location: statement.location
        });
        instructions.push({ kind: "label", name: endLabel, internal: true, location: statement.location });
        break;
      }
      case "if": {
        const constantCondition = constantConditionValue(statement.condition);
        if (constantCondition !== undefined) {
          lowerStatements(
            constantCondition ? statement.thenBranch : statement.elseBranch,
            instructions,
            nextInternalLabel,
            context,
            currentFunction,
            options
          );
          break;
        }
        if (statement.elseBranch.length > 0) {
          const thenTransfers = statementsAlwaysTransfer(statement.thenBranch);
          const elseTransfers = statementsAlwaysTransfer(statement.elseBranch);
          if (thenTransfers) {
            const elseLabel = nextInternalLabel();
            instructions.push({
              kind: "if-goto",
              condition: invertCondition(expandConditionExpression(statement.condition, instructions, context, options)),
              label: elseLabel,
              location: statement.location
            });
            lowerStatements(statement.thenBranch, instructions, nextInternalLabel, context, currentFunction, options);
            instructions.push({ kind: "label", name: elseLabel, internal: true, location: statement.location });
            lowerStatements(statement.elseBranch, instructions, nextInternalLabel, context, currentFunction, options);
          } else {
            const thenLabel = nextInternalLabel();
            instructions.push({ kind: "if-goto", condition: expandConditionExpression(statement.condition, instructions, context, options), label: thenLabel, location: statement.location });
            lowerStatements(statement.elseBranch, instructions, nextInternalLabel, context, currentFunction, options);
            if (!elseTransfers) {
              const endLabel = nextInternalLabel();
              instructions.push({ kind: "goto", label: endLabel, location: statement.location });
              instructions.push({ kind: "label", name: thenLabel, internal: true, location: statement.location });
              lowerStatements(statement.thenBranch, instructions, nextInternalLabel, context, currentFunction, options);
              instructions.push({ kind: "label", name: endLabel, internal: true, location: statement.location });
            } else {
              instructions.push({ kind: "label", name: thenLabel, internal: true, location: statement.location });
              lowerStatements(statement.thenBranch, instructions, nextInternalLabel, context, currentFunction, options);
            }
          }
        } else {
          const endLabel = nextInternalLabel();
          instructions.push({
            kind: "if-goto",
            condition: invertCondition(expandConditionExpression(statement.condition, instructions, context, options)),
            label: endLabel,
            location: statement.location
          });
          lowerStatements(statement.thenBranch, instructions, nextInternalLabel, context, currentFunction, options);
          instructions.push({ kind: "label", name: endLabel, internal: true, location: statement.location });
        }
        break;
      }
    }
  }
}

function constantConditionValue(expression: Expression): boolean | undefined {
  if (expression.kind === "boolean") return expression.value;
  if (expression.kind === "number") return expression.value !== 0;
  if (expression.kind === "parenthesized") return constantConditionValue(expression.expression);
  return undefined;
}

function lowerExpression(expression: Expression, instructions: Instruction[], context: FunctionCallLoweringContext, options: LowerOptions): Expression {
  const expanded = expandFunctionCalls(expression, instructions, context);
  return options.testMode ? replaceTestRuntimeFunctionCalls(expanded) : expanded;
}

interface TerminalDispatchCase {
  readonly value: number;
  readonly statement: Extract<Statement, { kind: "if" }>;
}

interface TerminalDispatch {
  readonly selector: Extract<Expression, { kind: "identifier" }>;
  readonly cases: readonly TerminalDispatchCase[];
  readonly minimum: number;
  readonly maximum: number;
  readonly count: number;
}

interface CallDispatch extends TerminalDispatch {}

function terminalDispatchAt(statements: readonly Statement[], start: number): TerminalDispatch | undefined {
  const cases: TerminalDispatchCase[] = [];
  let selector: Extract<Expression, { kind: "identifier" }> | undefined;
  const values = new Set<number>();
  let index = start;

  while (index < statements.length) {
    const statement = statements[index];
    if (statement.kind !== "if" || statement.elseBranch.length > 0 || !statementsAlwaysTransfer(statement.thenBranch)) {
      break;
    }
    const comparison = dispatchComparison(statement.condition);
    if (!comparison || (selector && normalizeName(comparison.selector.name) !== normalizeName(selector.name)) || values.has(comparison.value)) {
      break;
    }
    selector ??= comparison.selector;
    values.add(comparison.value);
    cases.push({ value: comparison.value, statement });
    index += 1;
  }

  if (!selector || cases.length < 3) {
    return undefined;
  }
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const span = maximum - minimum + 1;
  if (span > 9 || cases.length * 2 < span) {
    return undefined;
  }
  return { selector, cases, minimum, maximum, count: cases.length };
}

function callDispatchAt(statements: readonly Statement[], start: number): CallDispatch | undefined {
  const cases: TerminalDispatchCase[] = [];
  let selector: Extract<Expression, { kind: "identifier" }> | undefined;
  const values = new Set<number>();
  let index = start;

  while (index < statements.length) {
    const statement = statements[index];
    if (statement.kind !== "if" || statement.elseBranch.length > 0 || !isSingleCallBranch(statement.thenBranch)) {
      break;
    }
    const comparison = dispatchComparison(statement.condition);
    if (!comparison || (selector && normalizeName(comparison.selector.name) !== normalizeName(selector.name)) || values.has(comparison.value)) {
      break;
    }
    selector ??= comparison.selector;
    values.add(comparison.value);
    cases.push({ value: comparison.value, statement });
    index += 1;
  }

  if (!selector || cases.length < 3) {
    return undefined;
  }
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const span = maximum - minimum + 1;
  if (span > 9 || cases.length * 2 < span) {
    return undefined;
  }
  return { selector, cases, minimum, maximum, count: cases.length };
}

function isSingleCallBranch(statements: readonly Statement[]): boolean {
  const executable = statements.filter((statement) => !isNonExecutableStatement(statement));
  return executable.length === 1 && (executable[0].kind === "function-call-statement" || executable[0].kind === "gosub");
}

function isNonExecutableStatement(statement: Statement): boolean {
  return statement.kind === "comment" || statement.kind === "const" || statement.kind === "enum" || statement.kind === "local" || statement.kind === "struct";
}

function oneBasedDispatchExpression(dispatch: Pick<TerminalDispatch, "selector" | "minimum">): Expression {
  const dispatchOffset = 1 - dispatch.minimum;
  return dispatchOffset === 0
    ? dispatch.selector
    : binaryExpression(
        dispatchOffset > 0 ? "+" : "-",
        dispatch.selector,
        numberExpression(Math.abs(dispatchOffset), dispatch.selector.location),
        dispatch.selector.location
      );
}

function dispatchComparison(expression: Expression): { readonly selector: Extract<Expression, { kind: "identifier" }>; readonly value: number } | undefined {
  const candidate = expression.kind === "parenthesized" ? expression.expression : expression;
  if (candidate.kind !== "binary" || candidate.operator !== "=") {
    return undefined;
  }
  if (candidate.left.kind === "identifier" && candidate.right.kind === "number" && Number.isInteger(candidate.right.value)) {
    return { selector: candidate.left, value: candidate.right.value };
  }
  if (candidate.right.kind === "identifier" && candidate.left.kind === "number" && Number.isInteger(candidate.left.value)) {
    return { selector: candidate.right, value: candidate.left.value };
  }
  return undefined;
}

function statementsAlwaysTransfer(statements: readonly Statement[]): boolean {
  for (let index = statements.length - 1; index >= 0; index -= 1) {
    const statement = statements[index];
    if (isNonExecutableStatement(statement)) {
      continue;
    }
    if (statement.kind === "return" || statement.kind === "goto" || statement.kind === "end") {
      return true;
    }
    return statement.kind === "if" && statement.elseBranch.length > 0 &&
      statementsAlwaysTransfer(statement.thenBranch) && statementsAlwaysTransfer(statement.elseBranch);
  }
  return false;
}

function expandConditionExpression(expression: Expression, instructions: Instruction[], context: FunctionCallLoweringContext, options: LowerOptions): Expression {
  return preserveComplexModuloOperands(lowerExpression(expression, instructions, context, options), instructions, context);
}

function preserveComplexModuloOperands(expression: Expression, instructions: Instruction[], context: FunctionCallLoweringContext): Expression {
  switch (expression.kind) {
    case "binary": {
      const left = preserveComplexModuloOperands(expression.left, instructions, context);
      const right = preserveComplexModuloOperands(expression.right, instructions, context);
      if (expression.operator !== "MOD") {
        return { ...expression, left, right };
      }
      return {
        ...expression,
        left: preserveModuloOperand(left, instructions, context),
        right: preserveModuloOperand(right, instructions, context)
      };
    }
    case "parenthesized":
      return { ...expression, expression: preserveComplexModuloOperands(expression.expression, instructions, context) };
    case "unary":
      return { ...expression, operand: preserveComplexModuloOperands(expression.operand, instructions, context) };
    case "function-call":
      return { ...expression, args: expression.args.map((arg) => preserveComplexModuloOperands(arg, instructions, context)) };
    case "array-access":
      return { ...expression, indices: expression.indices.map((index) => preserveComplexModuloOperands(index, instructions, context)) };
    case "struct-field-access":
      return { ...expression, indices: expression.indices.map((index) => preserveComplexModuloOperands(index, instructions, context)) };
    case "number":
    case "string":
    case "boolean":
    case "color":
    case "identifier":
      return expression;
  }
}

function preserveModuloOperand(expression: Expression, instructions: Instruction[], context: FunctionCallLoweringContext): Expression {
  if (expression.kind === "number" || expression.kind === "identifier" || expression.kind === "array-access") {
    return expression;
  }
  const name = nextTempName(context, "");
  instructions.push({ kind: "let", name, expression, location: expression.location });
  return { kind: "identifier", name, location: expression.location };
}

function lowerElementMove(
  statement: Extract<Statement, { kind: "insert-element" | "remove-element" }>,
  mode: "insert" | "remove",
  instructions: Instruction[],
  nextInternalLabel: () => string,
  context: FunctionCallLoweringContext,
  options: LowerOptions
): void {
  if (statement.elementCount === undefined || !statement.fields) {
    throw new DiagnosticError(statement.location, `Internal error: ${mode === "insert" ? "INSERT_ELEMENT" : "REMOVE_ELEMENT"} was not analyzed before lowering.`);
  }

  const indexName = nextTempName(context, "");
  instructions.push({ kind: "let", name: indexName, expression: lowerExpression(statement.index, instructions, context, options), location: statement.location });
  const indexExpression = { kind: "identifier", name: indexName, location: statement.location } satisfies Expression;

  if (mode === "insert") {
    const insertValues = statement.fields.map((field) => {
      if (!("insertExpression" in field)) {
        throw new DiagnosticError(statement.location, "Internal error: INSERT_ELEMENT field is missing an insertion value.");
      }
      const tempName = nextTempName(context, field.valueType === "string" ? "$" : "");
      instructions.push({ kind: "let", name: tempName, expression: lowerExpression(field.insertExpression, instructions, context, options), location: statement.location });
      return { arrayName: field.arrayName, tempName, valueType: field.valueType };
    });

    const loopName = nextTempName(context, "");
    const startLabel = nextInternalLabel();
    const doneLabel = nextInternalLabel();
    const loopExpression = { kind: "identifier", name: loopName, location: statement.location } satisfies Expression;
    instructions.push({ kind: "let", name: loopName, expression: numberExpression(statement.elementCount - 2, statement.location), location: statement.location });
    instructions.push({ kind: "label", name: startLabel, internal: true, location: statement.location });
    instructions.push({ kind: "if-goto", condition: binaryExpression("<", loopExpression, indexExpression, statement.location), label: doneLabel, location: statement.location });
    for (const field of statement.fields) {
      instructions.push({
        kind: "array-let",
        name: field.arrayName,
        indices: [binaryExpression("+", loopExpression, numberExpression(1, statement.location), statement.location)],
        expression: { kind: "array-access", name: field.arrayName, indices: [loopExpression], valueType: field.valueType, location: statement.location },
        ...(field.valueType === "byte" ? { storageType: "byte" as const } : {}),
        location: statement.location
      });
    }
    instructions.push({ kind: "let", name: loopName, expression: binaryExpression("-", loopExpression, numberExpression(1, statement.location), statement.location), location: statement.location });
    instructions.push({ kind: "goto", label: startLabel, location: statement.location });
    instructions.push({ kind: "label", name: doneLabel, internal: true, location: statement.location });
    for (const field of insertValues) {
      instructions.push({
        kind: "array-let",
        name: field.arrayName,
        indices: [indexExpression],
        expression: { kind: "identifier", name: field.tempName, location: statement.location },
        ...(field.valueType === "byte" ? { storageType: "byte" as const } : {}),
        location: statement.location
      });
    }
    return;
  }

  const loopName = nextTempName(context, "");
  const startLabel = nextInternalLabel();
  const doneLabel = nextInternalLabel();
  const loopExpression = { kind: "identifier", name: loopName, location: statement.location } satisfies Expression;
  instructions.push({ kind: "let", name: loopName, expression: indexExpression, location: statement.location });
  instructions.push({ kind: "label", name: startLabel, internal: true, location: statement.location });
  instructions.push({ kind: "if-goto", condition: binaryExpression(">=", loopExpression, numberExpression(statement.elementCount - 1, statement.location), statement.location), label: doneLabel, location: statement.location });
  for (const field of statement.fields) {
    instructions.push({
      kind: "array-let",
      name: field.arrayName,
      indices: [loopExpression],
      expression: {
        kind: "array-access",
        name: field.arrayName,
        indices: [binaryExpression("+", loopExpression, numberExpression(1, statement.location), statement.location)],
        valueType: field.valueType,
        location: statement.location
      },
      ...(field.valueType === "byte" ? { storageType: "byte" as const } : {}),
      location: statement.location
    });
  }
  instructions.push({ kind: "let", name: loopName, expression: binaryExpression("+", loopExpression, numberExpression(1, statement.location), statement.location), location: statement.location });
  instructions.push({ kind: "goto", label: startLabel, location: statement.location });
  instructions.push({ kind: "label", name: doneLabel, internal: true, location: statement.location });
}

function containsCurrentForControl(statements: readonly Statement[], kind: "exit-for" | "continue-for"): boolean {
  for (const statement of statements) {
    if (statement.kind === kind) {
      return true;
    }
    if (statement.kind === "if") {
      if (containsCurrentForControl(statement.thenBranch, kind) || containsCurrentForControl(statement.elseBranch, kind)) {
        return true;
      }
    } else if (statement.kind === "while" || statement.kind === "repeat-until") {
      if (containsCurrentForControl(statement.body, kind)) {
        return true;
      }
    }
  }
  return false;
}

function expandInlineFunctionCall(
  definition: InlineFunctionImplementation,
  args: readonly Expression[],
  destinationName: string | undefined,
  instructions: Instruction[],
  nextInternalLabel: () => string,
  context: FunctionCallLoweringContext,
  options: LowerOptions
): Expression | undefined {
  const parameters = new Map<string, Expression>();
  for (let index = 0; index < args.length; index += 1) {
    parameters.set(normalizeName(definition.implementation.parameters[index].storageName), args[index]);
  }

  const body = substituteInlineStatements(definition.body, parameters);
  const final = body[body.length - 1];
  const bodyWithoutFinalReturn = final?.kind === "return" ? body.slice(0, -1) : body;
  if (destinationName && final?.kind === "return" && final.expression?.kind === "identifier"
    && canWriteInlineResultDirectly(definition, bodyWithoutFinalReturn, final.expression.name, destinationName, context, options)) {
    const replacements = new Map([[normalizeName(final.expression.name), { kind: "identifier" as const, name: destinationName, location: final.expression.location }]]);
    const renamed = renameInlineResultAssignments(substituteInlineStatements(bodyWithoutFinalReturn, replacements), final.expression.name, destinationName);
    lowerStatements(renamed, instructions, nextInternalLabel, context, undefined, options);
    return { kind: "identifier", name: destinationName, location: final.location };
  }
  lowerStatements(bodyWithoutFinalReturn, instructions, nextInternalLabel, context, undefined, options);

  if (destinationName && final?.kind === "return" && final.expression) {
    if (!expandFunctionCallIntoDestination(final.expression, destinationName, instructions, context)) {
      instructions.push({
        kind: "let",
        name: destinationName,
        expression: lowerExpression(final.expression, instructions, context, options),
        location: final.location
      });
    }
    return { kind: "identifier", name: destinationName, location: final.location };
  }

  return destinationName ? { kind: "identifier", name: destinationName, location: definition.body[0]?.location ?? { filename: "<unknown>", line: 1 } } : undefined;
}

function canWriteInlineResultDirectly(definition: InlineFunctionImplementation, body: readonly Statement[], resultName: string, destinationName: string, context: FunctionCallLoweringContext, options: LowerOptions): boolean {
  const result = normalizeName(resultName);
  const destination = normalizeName(destinationName);
  if (result === destination || !isIntegerVariableName(resultName) || !isIntegerVariableName(destinationName)
    || !options.sourceNames || options.sourceNames.has(destination)
    || !definition.implementation.locals.some((local) => normalizeName(local.storageName) === result)
    || [...definition.implementation.locals, ...definition.implementation.parameters].some((local) => normalizeName(local.storageName) === destination)
    || ![...context.functions.values(), ...[...(context.inlineFunctions?.values() ?? [])].map((item) => item.implementation)]
      .some((implementation) => implementation.locals.some((local) => normalizeName(local.storageName) === destination))) return false;

  const mentions = (expression: Expression, name: string): boolean => {
    switch (expression.kind) {
      case "identifier": return normalizeName(expression.name) === name;
      case "array-access": return normalizeName(expression.name) === name || expression.indices.some((item) => mentions(item, name))
        || (expression.fixedWidthStorageLength !== undefined && mentions(expression.fixedWidthStorageLength, name))
        || (expression.fixedWidthStorageStart !== undefined && mentions(expression.fixedWidthStorageStart, name));
      case "struct-field-access": return expression.indices.some((item) => mentions(item, name));
      case "function-call": return expression.args.some((item) => mentions(item, name));
      case "parenthesized": return mentions(expression.expression, name);
      case "unary": return mentions(expression.operand, name);
      case "binary": return mentions(expression.left, name) || mentions(expression.right, name);
      default: return false;
    }
  };
  const check = (statements: readonly Statement[], assigned: boolean): boolean | undefined => {
    for (const statement of statements) {
      if (statement.kind === "comment") continue;
      if (statement.kind === "if") {
        if (mentions(statement.condition, destination) || (!assigned && mentions(statement.condition, result))) return undefined;
        const left = check(statement.thenBranch, assigned);
        const right = check(statement.elseBranch, assigned);
        if (left === undefined || right === undefined) return undefined;
        assigned = left && right;
      } else if (statement.kind === "let" || statement.kind === "function-call-statement") {
        const expression = statement.expression;
        if (mentions(expression, destination) || (!assigned && mentions(expression, result))) return undefined;
        if (statement.kind === "let") {
          if (normalizeName(statement.name) === destination) return undefined;
          if (normalizeName(statement.name) === result) assigned = true;
        }
      } else return undefined;
    }
    return assigned;
  };
  return check(body, false) === true;
}

function renameInlineResultAssignments(statements: readonly Statement[], resultName: string, destinationName: string): readonly Statement[] {
  return statements.map((statement) => {
    if (statement.kind === "let" && normalizeName(statement.name) === normalizeName(resultName)) return { ...statement, name: destinationName };
    if (statement.kind === "if") return { ...statement, thenBranch: renameInlineResultAssignments(statement.thenBranch, resultName, destinationName), elseBranch: renameInlineResultAssignments(statement.elseBranch, resultName, destinationName) };
    return statement;
  });
}

function substituteInlineStatements(statements: readonly Statement[], parameters: ReadonlyMap<string, Expression>): readonly Statement[] {
  return statements.map((statement) => substituteInlineStatement(statement, parameters));
}

function substituteInlineStatement(statement: Statement, parameters: ReadonlyMap<string, Expression>): Statement {
  switch (statement.kind) {
    case "pen-colors": return statement;
    case "const":
      return { ...statement, expression: substituteInlineExpression(statement.expression, parameters) };
    case "dim":
      return { ...statement, dimensions: statement.dimensions.map((dimension) => substituteInlineExpression(dimension, parameters)) };
    case "cls":
      return statement.color ? { ...statement, color: substituteInlineExpression(statement.color, parameters) } : statement;
    case "border-color":
    case "text-color":
    case "screen-background-color":
    case "cell-text-color":
    case "cell-background-color":
      return { ...statement, color: substituteInlineExpression(statement.color, parameters) };
    case "print":
      return {
        ...statement,
        items: statement.items.map((item) => substituteInlineExpression(item, parameters)),
        ...(statement.at
          ? {
              at: {
                ...statement.at,
                row: substituteInlineExpression(statement.at.row, parameters),
                column: substituteInlineExpression(statement.at.column, parameters)
              }
            }
          : {})
      };
    case "set-column":
      return { ...statement, column: substituteInlineExpression(statement.column, parameters) };
    case "beep":
      return { ...statement, duration: substituteInlineExpression(statement.duration, parameters), pitch: substituteInlineExpression(statement.pitch, parameters) };
    case "set-position":
      return {
        ...statement,
        row: substituteInlineExpression(statement.row, parameters),
        column: substituteInlineExpression(statement.column, parameters)
      };
    case "print-device":
      return { ...statement, items: statement.items.map((item) => substituteInlineExpression(item, parameters)) };
    case "input":
    case "save-file":
    case "load-file":
    case "delete-file":
      return statement;
    case "let":
      return { ...statement, expression: substituteInlineExpression(statement.expression, parameters) };
      case "array-let":
        return {
          ...statement,
          indices: statement.indices.map((index) => substituteInlineExpression(index, parameters)),
          expression: substituteInlineExpression(statement.expression, parameters)
        };
    case "struct-field-let":
      return {
        ...statement,
        indices: statement.indices.map((index) => substituteInlineExpression(index, parameters)),
        expression: substituteInlineExpression(statement.expression, parameters)
      };
    case "function-call-statement":
      return {
        ...statement,
        expression: { ...statement.expression, args: statement.expression.args.map((arg) => substituteInlineExpression(arg, parameters)) }
      };
    case "insert-element":
      return {
        ...statement,
        target: substituteInlineExpression(statement.target, parameters),
        index: substituteInlineExpression(statement.index, parameters),
        value: substituteInlineExpression(statement.value, parameters),
        fields: statement.fields?.map((field) => ({ ...field, insertExpression: substituteInlineExpression(field.insertExpression, parameters) }))
      };
    case "remove-element":
      return {
        ...statement,
        target: substituteInlineExpression(statement.target, parameters),
        index: substituteInlineExpression(statement.index, parameters)
      };
    case "return":
      return statement.expression ? { ...statement, expression: substituteInlineExpression(statement.expression, parameters) } : statement;
    case "randomize":
      return statement.seed ? { ...statement, seed: substituteInlineExpression(statement.seed, parameters) } : statement;
    case "for":
      return {
        ...statement,
        start: substituteInlineExpression(statement.start, parameters),
        limit: substituteInlineExpression(statement.limit, parameters),
        ...(statement.step ? { step: substituteInlineExpression(statement.step, parameters) } : {}),
        body: substituteInlineStatements(statement.body, parameters)
      };
    case "while":
      return { ...statement, condition: substituteInlineExpression(statement.condition, parameters), body: substituteInlineStatements(statement.body, parameters) };
    case "repeat-until":
      return { ...statement, body: substituteInlineStatements(statement.body, parameters), condition: substituteInlineExpression(statement.condition, parameters) };
    case "if":
      return {
        ...statement,
        condition: substituteInlineExpression(statement.condition, parameters),
        thenBranch: substituteInlineStatements(statement.thenBranch, parameters),
        elseBranch: substituteInlineStatements(statement.elseBranch, parameters)
      };
    case "data":
      return { ...statement, values: statement.values.map((value) => substituteInlineExpression(value, parameters)) };
    case "struct":
    case "comment":
      return statement;
    case "uses":
    case "hot-module":
      return statement;
    case "label":
    case "open-device":
    case "close-device":
    case "read":
    case "suppress-scroll-prompt":
    case "program-mode":
    case "restore":
    case "goto":
    case "gosub":
    case "end":
    case "local":
    case "function":
    case "test":
    case "globals":
    case "enum":
    case "exit-for":
    case "continue-for":
    case "assert-true":
    case "assert-false":
    case "assert-eq":
    case "assert-ne":
    case "assert-print":
    case "assert-printat":
    case "assert-beep":
    case "assert-screen-border-color":
    case "assert-screen-background-color":
    case "assert-screen-text-color":
    case "assert-cell-text-color":
    case "assert-cell-background-color":
      return statement;
  }
}

function substituteInlineExpression(expression: Expression, parameters: ReadonlyMap<string, Expression>): Expression {
  switch (expression.kind) {
    case "identifier":
      return parameters.get(normalizeName(expression.name)) ?? expression;
    case "array-access":
      return { ...expression, indices: expression.indices.map((index) => substituteInlineExpression(index, parameters)) };
    case "struct-field-access":
      return { ...expression, indices: expression.indices.map((index) => substituteInlineExpression(index, parameters)) };
    case "function-call":
      return { ...expression, args: expression.args.map((arg) => substituteInlineExpression(arg, parameters)) };
    case "parenthesized":
      return { ...expression, expression: substituteInlineExpression(expression.expression, parameters) };
    case "unary":
      return { ...expression, operand: substituteInlineExpression(expression.operand, parameters) };
    case "binary":
      return { ...expression, left: substituteInlineExpression(expression.left, parameters), right: substituteInlineExpression(expression.right, parameters) };
    case "number":
    case "string":
    case "boolean":
    case "color":
      return expression;
  }
}

type ForLoopStaticBehavior = "runs" | "skips" | "unknown";

function forLoopStaticBehavior(start: Expression, limit: Expression, step: Expression | undefined): ForLoopStaticBehavior {
  if (start.kind !== "number" || limit.kind !== "number" || (step && step.kind !== "number")) {
    return "unknown";
  }

  const stepValue = step?.value ?? 1;
  if (stepValue >= 0) {
    return start.value > limit.value ? "skips" : "runs";
  }
  return start.value < limit.value ? "skips" : "runs";
}

function forLoopSkipCondition(start: Expression, limit: Expression, step: Expression | undefined, location: SourceLocation): Expression {
  if (!step) {
    return binaryExpression(">", start, limit, location);
  }

  if (step.kind === "number") {
    return step.value >= 0 ? binaryExpression(">", start, limit, location) : binaryExpression("<", start, limit, location);
  }

  return binaryExpression(
    "OR",
    binaryExpression("AND", binaryExpression(">=", step, numberExpression(0, location), location), binaryExpression(">", start, limit, location), location),
    binaryExpression("AND", binaryExpression("<", step, numberExpression(0, location), location), binaryExpression("<", start, limit, location), location),
    location
  );
}

function numberExpression(value: number, location: SourceLocation): Expression {
  return { kind: "number", value, raw: value.toString(), location };
}

function colorNumber(color: Extract<Expression, { kind: "color" }>): number {
  switch (color.color) {
    case "BLACK":
      return 0;
    case "BLUE":
      return 1;
    case "RED":
      return 2;
    case "MAGENTA":
      return 3;
    case "GREEN":
      return 4;
    case "CYAN":
      return 5;
    case "YELLOW":
      return 6;
    case "WHITE":
      return 7;
  }
}

function stringExpression(value: string, location: SourceLocation): Expression {
  return { kind: "string", value, location };
}

function identifierExpression(name: string, location: SourceLocation): Expression {
  return { kind: "identifier", name, location };
}

function binaryExpression(operator: Extract<Expression, { kind: "binary" }>["operator"], left: Expression, right: Expression, location: SourceLocation): Expression {
  return { kind: "binary", operator, left, right, location };
}

export function invertCondition(expression: Expression): Expression {
  if (expression.kind === "parenthesized") {
    return { ...expression, expression: invertCondition(expression.expression) };
  }
  if (expression.kind === "unary" && expression.operator === "NOT") {
    return expression.operand;
  }
  if (expression.kind === "binary") {
    if (expression.operator === "AND" || expression.operator === "OR") {
      return binaryExpression(
        expression.operator === "AND" ? "OR" : "AND",
        invertCondition(expression.left),
        invertCondition(expression.right),
        expression.location
      );
    }
    const inverted = invertedComparisonOperators[expression.operator];
    if (inverted) {
      return { ...expression, operator: inverted };
    }
  }
  return binaryExpression("=", expression, numberExpression(0, expression.location), expression.location);
}

const invertedComparisonOperators: Partial<Record<Extract<Expression, { kind: "binary" }>["operator"], Extract<Expression, { kind: "binary" }>["operator"]>> = {
  "=": "<>",
  "<>": "=",
  "<": ">=",
  "<=": ">",
  ">": "<=",
  ">=": "<"
};

function collectUserLabels(statements: readonly Statement[], seen = new Map<string, SourceLocation>()): ReadonlySet<string> {
  for (const statement of statements) {
    if (statement.kind === "label") {
      const key = normalizeLabel(statement.name);
      const existing = seen.get(key);
      if (existing) {
        throw new DiagnosticError(statement.location, `Duplicate label "${statement.name}" first defined at ${existing.filename}:${existing.line}.`);
      }
      seen.set(key, statement.location);
      continue;
    }

    if (statement.kind === "if") {
      collectUserLabels(statement.thenBranch, seen);
      collectUserLabels(statement.elseBranch, seen);
    } else if (statement.kind === "for") {
      collectUserLabels(statement.body, seen);
    } else if (statement.kind === "while" || statement.kind === "repeat-until") {
      collectUserLabels(statement.body, seen);
    } else if (statement.kind === "function" || statement.kind === "test") {
      collectUserLabels(statement.body, seen);
    } else if (statement.kind === "globals") {
      collectUserLabels(statement.body, seen);
    }
  }

  return new Set(seen.keys());
}

function buildLabelMap(instructions: readonly Instruction[]): ReadonlyMap<string, LabelDefinition> {
  const labels = new Map<string, LabelDefinition>();

  instructions.forEach((instruction, index) => {
    if (instruction.kind !== "label") {
      return;
    }

    const key = normalizeLabel(instruction.name);
    if (labels.has(key)) {
      throw new DiagnosticError(instruction.location, `Duplicate label "${instruction.name}".`);
    }

    labels.set(key, {
      name: instruction.name,
      index,
      location: instruction.location,
      internal: instruction.internal
    });
  });

  return labels;
}

function validateReferences(instructions: readonly Instruction[], labels: ReadonlyMap<string, LabelDefinition>): void {
  for (const instruction of instructions) {
    if (instruction.kind === "on-goto" || instruction.kind === "on-gosub") {
      for (const label of [...instruction.labels, instruction.fallbackLabel]) {
        if (!labels.has(normalizeLabel(label))) {
          throw new DiagnosticError(instruction.location, `Undefined label "${label}".`);
        }
      }
      continue;
    }
    if (instruction.kind !== "goto" && instruction.kind !== "gosub" && instruction.kind !== "if-goto" && instruction.kind !== "if-gosub") {
      continue;
    }

    if (!labels.has(normalizeLabel(instruction.label))) {
      throw new DiagnosticError(instruction.location, `Undefined label "${instruction.label}".`);
    }
  }
}

function internalLabelGenerator(userLabels: ReadonlySet<string>): () => string {
  let nextId = 1;
  const used = new Set(userLabels);

  return () => {
    while (true) {
      const candidate = `__mb_${nextId}`;
      nextId += 1;
      const key = normalizeLabel(candidate);
      if (!used.has(key)) {
        used.add(key);
        return candidate;
      }
    }
  };
}

export function normalizeLabel(label: string): string {
  return normalizeName(label);
}
