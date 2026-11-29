
import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
}

const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  }
);

const POLL_MS = Number(process.env.POLL_INTERVAL_MS || 2500);
const BATCH_SIZE = Number(process.env.BATCH_SIZE || 2);

const MAX_SOURCE_BYTES = 64 * 1024;
const MAX_INPUT_BYTES = 16 * 1024;
const MAX_OUTPUT_BYTES = 64 * 1024;
const RUN_TIMEOUT_MS = 9000;

const normalize = (value) =>
  String(value ?? "").replace(/\r\n/g, "\n").trim();

class JavaExecutionError extends Error {
  constructor(message, kind = "execution_error") {
    super(message);
    this.name = "JavaExecutionError";
    this.kind = kind;
  }
}

// ------------------------------------------------------------
// DYFAPA OUTPUT EVALUATION
// ------------------------------------------------------------

function evaluateWithDyFAPA(expected, actual) {
  const cleanExpected = normalize(expected);
  const cleanActual = normalize(actual);

  if (
    cleanExpected !== "" &&
    cleanActual !== "" &&
    !Number.isNaN(Number(cleanExpected)) &&
    !Number.isNaN(Number(cleanActual))
  ) {
    const expectedNumber = Number(cleanExpected);
    const actualNumber = Number(cleanActual);

    return expectedNumber === actualNumber
      ? {
          isCorrect: true,
          score: 1,
          feedback: "Correct numeric output. Your answer matches the expected value."
        }
      : {
          isCorrect: false,
          score: 0,
          feedback: `Incorrect numeric value. Expected ${expectedNumber} but got ${actualNumber}. Review your calculation and output logic.`
        };
  }

  if (cleanExpected === cleanActual) {
    return {
      isCorrect: true,
      score: 1,
      feedback: "Correct output. Your program produced the expected result."
    };
  }

  if (cleanExpected.toLowerCase() === cleanActual.toLowerCase()) {
    return {
      isCorrect: false,
      score: 0.5,
      feedback: "Your output matches the expected text except for letter casing. Check whether your output must use uppercase or lowercase characters."
    };
  }

  if (
    ["true", "false"].includes(cleanExpected.toLowerCase()) &&
    ["true", "false"].includes(cleanActual.toLowerCase())
  ) {
    return {
      isCorrect: false,
      score: 0,
      feedback: `Incorrect boolean result. Expected ${cleanExpected} but received ${cleanActual}. Review your conditional expression and logical operators.`
    };
  }

  if (!cleanActual) {
    return {
      isCorrect: false,
      score: 0,
      feedback: "Your program did not produce any output. Check whether your input is being read correctly and whether the required output statement is executed."
    };
  }

  return {
    isCorrect: false,
    score: 0,
    feedback: `Output does not match the expected result. Expected: "${cleanExpected.slice(0, 500)}". Actual: "${cleanActual.slice(0, 500)}". Review your program logic and output formatting.`
  };
}

// ------------------------------------------------------------
// THREE-LEVEL FEEDBACK SYSTEM
// ------------------------------------------------------------

// The level is determined by the RAW percentage.
// Repeat-attempt penalties must not affect this calculation.

function getFeedbackLevel(rawPercentage) {
  if (rawPercentage < 40) return 1;
  if (rawPercentage <= 70) return 2;
  return 3;
}

// Extract the Auto-JAT input conditions associated with
// the test case. We retain the actual condition labels rather
// than assuming what every abbreviation means.

function getInputConditionContext(testCase) {
  const inputs = Array.isArray(testCase?.input_metadata?.inputs)
    ? testCase.input_metadata.inputs
    : [];

  if (!inputs.length) return "";

  return inputs
    .map((input) => {
      const variable = input.inputVariable || "input";
      const condition = input.inputCondition || "generated condition";

      return `${variable} (${condition})`;
    })
    .join(", ");
}

function classifyFeedback(result) {
  const feedback = String(result?.feedback || "");
  const actual = String(result?.actual_output || "");
  const combined = `${feedback} ${actual}`.toLowerCase();

  if (/timed out|timeout|execution timed out/.test(combined)) {
    return "timeout";
  }

  if (/source file exceeds|source_limit/.test(combined)) {
    return "source_limit";
  }

  if (/test input exceeds|input_limit/.test(combined)) {
    return "input_limit";
  }

  if (/output exceeded|output_limit/.test(combined)) {
    return "output_limit";
  }

  if (
    /cannot find symbol|';' expected|illegal start|reached end of file|class, interface, enum|compilation failed|compile_error/.test(combined)
  ) {
    return "compile_error";
  }

  if (/inputmismatchexception/.test(combined)) {
    return "input_mismatch";
  }

  if (/numberformatexception/.test(combined)) {
    return "number_format";
  }

  if (/arrayindexoutofboundsexception/.test(combined)) {
    return "array_index";
  }

  if (/stringindexoutofboundsexception/.test(combined)) {
    return "string_index";
  }

  if (/nullpointerexception/.test(combined)) {
    return "null_value";
  }

  if (/arithmeticexception/.test(combined)) {
    return "arithmetic";
  }

  if (/nosuchelementexception/.test(combined)) {
    return "missing_input";
  }

  if (/did not produce any output|empty output/.test(combined)) {
    return "no_output";
  }

  if (/letter casing|case-sensitive|casing/.test(combined)) {
    return "casing";
  }

  if (/incorrect boolean|boolean result/.test(combined)) {
    return "boolean";
  }

  if (/incorrect numeric|numeric value/.test(combined)) {
    return "numeric";
  }

  if (/wrong exception|expected exception|unexpected java exception|exception in thread/.test(combined)) {
    return "exception";
  }

  if (/unable to start java|process_error/.test(combined)) {
    return "process_error";
  }

  if (/output does not match|incorrect output/.test(combined)) {
    return "output_mismatch";
  }

  return "general";
}

function cleanDiagnostic(value, limit = 450) {
  return String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim()
    .slice(0, limit);
}

// Generate feedback after the entire attempt has been graded.
// The three levels change the language and depth of explanation.

function buildLevelFeedback(result, testCase, level) {
  const passed = Boolean(result.passed);
  const category = classifyFeedback(result);
  const condition = getInputConditionContext(testCase);

  if (passed) {
    if (level === 1) {
      return "Good work! Your program produced the correct result for this test. Keep using the same approach and check that your other test cases work too.";
    }

    if (level === 2) {
      return "This test passed. Your program handled the supplied input and produced the expected output. Continue checking your logic against the remaining test conditions.";
    }

    return "Passed. The actual output matches the expected result for this test case.";
  }

  let message = "";

  switch (category) {
    case "timeout":
      if (level === 1) {
        message = "Your program took too long to finish. It may be repeating the same steps without stopping. Check your loops and make sure they eventually end.";
      } else if (level === 2) {
        message = "Execution exceeded the allowed time. Review loop termination conditions, repeated calculations, and any operations that may be running unnecessarily.";
      } else {
        message = "Execution timed out after 9 seconds. Inspect loop termination, nested loops, and inefficient repeated operations.";
      }
      break;

    case "compile_error":
      if (level === 1) {
        message = "Java could not build your program. This usually means something is written incorrectly. Check spelling, brackets, semicolons, and the compiler message.";
      } else if (level === 2) {
        message = "Compilation failed before the program could run. Inspect the compiler diagnostic for the reported line and check syntax, identifiers, declarations, and Java types.";
      } else {
        message = `Compilation failed. Check the Java compiler diagnostic: ${cleanDiagnostic(result.feedback, 350)}`;
      }
      break;

    case "input_mismatch":
      if (level === 1) {
        message = "Your program tried to read a type of value that did not match the input. For example, it may have expected a number but received text. Check how you read the input.";
      } else if (level === 2) {
        message = "An InputMismatchException occurred. The input-reading operation expected a different data type or token format. Check your Scanner methods and the order in which values are read.";
      } else {
        message = "InputMismatchException: the input token does not match the type requested by the input-reading operation. Check Scanner method selection, token order, and the generated input.";
      }
      break;

    case "number_format":
      if (level === 1) {
        message = "Your program tried to turn some text into a number, but the text was not in a format it could understand. Check the value before converting it.";
      } else if (level === 2) {
        message = "A NumberFormatException occurred. A string-to-number conversion received an invalid numeric representation. Check parsing operations and the values supplied to them.";
      } else {
        message = "NumberFormatException: a numeric conversion received an invalid string. Inspect parseInt, parseDouble, or equivalent conversion operations and validate the input before conversion.";
      }
      break;

    case "array_index":
      if (level === 1) {
        message = "Your program tried to access an item in a list or array that does not exist. Check the position you are using and how many items are available.";
      } else if (level === 2) {
        message = "An ArrayIndexOutOfBoundsException occurred. An array was accessed with an index outside its valid range. Check loop boundaries and index calculations.";
      } else {
        message = "ArrayIndexOutOfBoundsException: an array index is outside the range 0 to length - 1. Inspect index calculations, loop limits, and array initialization.";
      }
      break;

    case "string_index":
      if (level === 1) {
        message = "Your program tried to read a character from a position that does not exist in the text. Check the position and the length of the text.";
      } else if (level === 2) {
        message = "A StringIndexOutOfBoundsException occurred. A string operation used an invalid character position. Check substring boundaries and character indexes.";
      } else {
        message = "StringIndexOutOfBoundsException: a string index or substring boundary is invalid. Check index calculations against the string length.";
      }
      break;

    case "null_value":
      if (level === 1) {
        message = "Your program tried to use something that does not contain a value. Check whether the variable was given a value before using it.";
      } else if (level === 2) {
        message = "A NullPointerException occurred. Your code attempted to access a field, method, or operation through a null reference. Check object initialization and input-dependent values.";
      } else {
        message = "NullPointerException: a null reference was dereferenced. Identify the reference used at the failing operation and verify initialization before access.";
      }
      break;

    case "arithmetic":
      if (level === 1) {
        message = "Your program encountered a calculation it could not complete. Check the numbers being used, especially whether a division operation uses zero.";
      } else if (level === 2) {
        message = "An ArithmeticException occurred. Review arithmetic operations, especially integer division and divisors that may be zero.";
      } else {
        message = "ArithmeticException: inspect the arithmetic operation that failed, particularly integer division by zero.";
      }
      break;

    case "missing_input":
      if (level === 1) {
        message = "Your program tried to read another value, but no value was available. Check whether you are reading the correct number of inputs.";
      } else if (level === 2) {
        message = "A NoSuchElementException occurred because an input-reading operation requested a token that was not available. Check the number and order of input reads.";
      } else {
        message = "NoSuchElementException: the input-reading operation requested a token when no token remained. Check the expected input count and reading sequence.";
      }
      break;

    case "no_output":
      if (level === 1) {
        message = "Your program did not show an answer. Check whether it reaches the part that displays the result.";
      } else if (level === 2) {
        message = "No output was produced. Check whether the required output statement is reached and whether the input-reading and conditional paths allow execution to continue.";
      } else {
        message = "The program produced no output. Inspect the execution path, conditional branches, and output statements.";
      }
      break;

    case "casing":
      if (level === 1) {
        message = "Your answer is almost right, but some letters use the wrong uppercase or lowercase format. Check the exact letter casing required.";
      } else if (level === 2) {
        message = "The output differs only in letter casing. Text comparison is case-sensitive, so verify capitalization against the required output.";
      } else {
        message = `Case mismatch. Expected: "${cleanDiagnostic(result.expected_output, 180)}". Actual: "${cleanDiagnostic(result.actual_output, 180)}". Correct the output capitalization.`;
      }
      break;

    case "boolean":
      if (level === 1) {
        message = "Your program gave the opposite true-or-false answer. Check the conditions used to make that decision.";
      } else if (level === 2) {
        message = "The Boolean result is incorrect. Review the conditional expression, comparison operators, and logical operators that determine the result.";
      } else {
        message = `Boolean mismatch. Expected: ${cleanDiagnostic(result.expected_output, 120)}. Actual: ${cleanDiagnostic(result.actual_output, 120)}. Inspect the condition and its logical operators.`;
      }
      break;

    case "numeric":
      if (level === 1) {
        message = "Your program calculated a different number from the expected answer. Check the calculation and the values used.";
      } else if (level === 2) {
        message = "The numeric output is incorrect. Compare the expected and actual values, then review the formula, operators, and input values used in the calculation.";
      } else {
        message = `Numeric mismatch. Expected: ${cleanDiagnostic(result.expected_output, 180)}. Actual: ${cleanDiagnostic(result.actual_output, 180)}. Inspect the calculation and numeric output.`;
      }
      break;

    case "exception":
      if (level === 1) {
        message = "Your program stopped because it encountered an unexpected problem while running. Check the input and the operation that caused the program to stop.";
      } else if (level === 2) {
        message = "The program encountered an unexpected Java exception or did not produce the exception configured for this test. Review the exception type and the input condition that triggers it.";
      } else {
        message = `Exception-related failure. Review the execution diagnostic: ${cleanDiagnostic(result.feedback, 450)}`;
      }
      break;

    case "process_error":
      if (level === 1) {
        message = "The system could not start your Java program. This may be an execution environment problem rather than a mistake in your answer.";
      } else if (level === 2) {
        message = "The Java process could not be started. This is an execution environment issue and does not necessarily indicate an error in your program logic.";
      } else {
        message = `Java process startup failed: ${cleanDiagnostic(result.feedback, 350)}`;
      }
      break;

    case "source_limit":
      message = "Your submitted source file exceeds the allowed size. Reduce unnecessary content and submit a smaller source file.";
      break;

    case "input_limit":
      message = "The test input exceeds the worker's configured input limit. This is an assessment execution constraint.";
      break;

    case "output_limit":
      message = "Your program produced more output than the execution limit allows. Check for repeated printing or an output loop that does not stop.";
      break;

    default:
      if (level === 1) {
        message = "Your program's answer did not match what this test expected. Look carefully at the input, the steps your program follows, and the answer it displays.";
      } else if (level === 2) {
        message = "The actual result does not match the expected result. Trace the input through your program and inspect the relevant calculation, condition, and output formatting.";
      } else {
        message = `Test failed. Expected: "${cleanDiagnostic(result.expected_output, 220)}". Actual: "${cleanDiagnostic(result.actual_output, 220)}". Review the logic responsible for this result.`;
      }
      break;
  }

  if (condition) {
    if (level === 1) {
      message += ` This test checks the input condition for ${condition}.`;
    } else if (level === 2) {
      message += ` Relevant Auto-JAT input condition: ${condition}. Check how your program handles this generated condition.`;
    } else {
      message += ` Auto-JAT condition: ${condition}. Verify the corresponding branch or input-handling logic.`;
    }
  }

  return message;
}

// ------------------------------------------------------------
// JAVA EXCEPTION PARSING
// ------------------------------------------------------------

function parseJavaException(stderr) {
  const match = String(stderr || "").match(
    /Exception in thread "main"\s+([\w.$]+)(?::\s*(.*))?/
  );

  if (!match) return null;

  return {
    exceptionClass: match[1],
    exceptionMessage: (match[2] || "").trim()
  };
}

// ------------------------------------------------------------
// EXECUTION RULE RESOLUTION
// ------------------------------------------------------------

function resolveCaseExecutionRule(testCase, rulesByKey) {
  const inputs = Array.isArray(testCase.input_metadata?.inputs)
    ? testCase.input_metadata.inputs
    : [];

  const matchedRules = inputs
    .map((input) => {
      const key = JSON.stringify([
        input.inputVariable,
        input.inputCondition
      ]);

      return rulesByKey.get(key);
    })
    .filter(Boolean);

  const exceptionRules = matchedRules.filter(
    (rule) => rule.execution_mode === "expected_exception"
  );

  const exceptionClasses = [
    ...new Set(
      exceptionRules
        .map((rule) => rule.exception_class)
        .filter(Boolean)
    )
  ];

  if (exceptionClasses.length > 1) {
    throw new Error(
      `Test case "${testCase.title}" combines conflicting expected exceptions: ${exceptionClasses.join(", ")}. Configure one exception class for the generated case.`
    );
  }

  if (exceptionClasses.length === 1) {
    return {
      executionMode: "expected_exception",
      exceptionClass: exceptionClasses[0]
    };
  }

  const expectsInvalidInputHandling = matchedRules.some(
    (rule) => rule.execution_mode === "handle_invalid"
  );

  if (expectsInvalidInputHandling) {
    return {
      executionMode: "handle_invalid",
      exceptionClass: null
    };
  }

  return {
    executionMode: "normal",
    exceptionClass: null
  };
}

async function loadExecutionRules(assessmentId) {
  const { data, error } = await supabase
    .from("coding_execution_rules")
    .select(
      "input_variable,condition_key,execution_mode,exception_class"
    )
    .eq("assessment_id", assessmentId);

  if (error) throw error;

  const rulesByKey = new Map();

  for (const rule of data || []) {
    const key = JSON.stringify([
      rule.input_variable,
      rule.condition_key
    ]);

    rulesByKey.set(key, rule);
  }

  return rulesByKey;
}

// ------------------------------------------------------------
// JAVA EXECUTION
// ------------------------------------------------------------

async function runJava(source, filename, input) {
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) {
    throw new JavaExecutionError(
      "Source file exceeds 64 KB.",
      "source_limit"
    );
  }

  if (Buffer.byteLength(input || "", "utf8") > MAX_INPUT_BYTES) {
    throw new JavaExecutionError(
      "Test input exceeds 16 KB.",
      "input_limit"
    );
  }

  const declared =
    source.match(/public\s+class\s+([A-Za-z_$][\w$]*)/) ||
    source.match(/class\s+([A-Za-z_$][\w$]*)/);

  const className = declared?.[1] || "Main";

  if (!/^[A-Za-z_$][\w$]*$/.test(className)) {
    throw new JavaExecutionError(
      "Invalid Java class name.",
      "compile_error"
    );
  }

  const safeFilename = `${className}.java`;
  const workDir = await mkdtemp(join(tmpdir(), "eduvia-java-"));
  const sourcePath = join(workDir, safeFilename);

  const javaEnv = {
    PATH: process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin",
    HOME: workDir,
    TMPDIR: workDir,
    LANG: "C.UTF-8"
  };

  const startedAt = Date.now();

  function execute(command, args, stdin = "", allowNonZero = false) {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: workDir,
        env: javaEnv,
        detached: true,
        stdio: ["pipe", "pipe", "pipe"]
      });

      let stdout = "";
      let stderr = "";
      let outputBytes = 0;
      let settled = false;

      const remaining = Math.max(
        1,
        RUN_TIMEOUT_MS - (Date.now() - startedAt)
      );

      const killGroup = () => {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          try {
            child.kill("SIGKILL");
          } catch {}
        }
      };

      const finish = (error, result) => {
        if (settled) return;

        settled = true;
        clearTimeout(timer);

        if (error) reject(error);
        else resolve(result);
      };

      const timer = setTimeout(() => {
        killGroup();

        finish(
          new JavaExecutionError(
            "Execution timed out (9 seconds total).",
            "timeout"
          )
        );
      }, remaining);

      const collect = (current, chunk) => {
        outputBytes += chunk.length;

        if (outputBytes > MAX_OUTPUT_BYTES) {
          killGroup();

          finish(
            new JavaExecutionError(
              "Program output exceeded 64 KB.",
              "output_limit"
            )
          );

          return current;
        }

        return current + chunk.toString("utf8");
      };

      child.stdout.on("data", (chunk) => {
        stdout = collect(stdout, chunk);
      });

      child.stderr.on("data", (chunk) => {
        stderr = collect(stderr, chunk);
      });

      child.on("error", (error) => {
        finish(
          new JavaExecutionError(
            `Unable to start ${command}: ${error.message}. Check that Java 21 JDK is installed.`,
            "process_error"
          )
        );
      });

      child.on("close", (code, signal) => {
        if (settled) return;

        if (code === 0 || allowNonZero) {
          finish(null, {
            stdout,
            stderr,
            code,
            signal
          });

          return;
        }

        finish(
          new JavaExecutionError(
            (
              stderr ||
              stdout ||
              `${command} exited (${code ?? signal}).`
            ).slice(0, 5000),
            "compile_error"
          )
        );
      });

      child.stdin.on("error", () => {});
      child.stdin.end(stdin);
    });
  }

  try {
    await writeFile(sourcePath, source, {
      encoding: "utf8",
      mode: 0o600
    });

    // Compile source.
    await execute(
      "javac",
      [
        "-proc:none",
        "-encoding", "UTF-8",
        "-d", workDir,
        sourcePath
      ]
    );

    // Run compiled Java program.
    const result = await execute(
      "java",
      [
        "-Xms16m",
        "-Xmx64m",
        "-XX:MaxMetaspaceSize=48m",
        "-cp", workDir,
        className
      ],
      input || "",
      true
    );

    const elapsed = Date.now() - startedAt;

    if (result.code === 0) {
      return {
        kind: "normal",
        output: result.stdout,
        stderr: result.stderr,
        elapsed
      };
    }

    const javaException = parseJavaException(result.stderr);

    if (javaException) {
      return {
        kind: "exception",
        output: result.stdout,
        stderr: result.stderr,
        exceptionClass: javaException.exceptionClass,
        exceptionMessage: javaException.exceptionMessage,
        elapsed
      };
    }

    throw new JavaExecutionError(
      (
        result.stderr ||
        result.stdout ||
        `Java process exited (${result.code ?? result.signal}).`
      ).slice(0, 5000),
      "runtime_error"
    );
  } finally {
    await rm(workDir, {
      recursive: true,
      force: true
    });
  }
}

// ------------------------------------------------------------
// STUDENT SUBMISSION GRADING
// ------------------------------------------------------------

async function gradeSubmission(submission) {
  const [
    { data: cases, error: casesError },
    { data: assessment, error: assessmentError }
  ] = await Promise.all([
    supabase
      .from("coding_test_cases")
      .select(
        "id,title,input_text,input_metadata,points,is_hidden,position"
      )
      .eq("assessment_id", submission.assessment_id)
      .order("position"),

    supabase
      .from("assessments")
      .select("points,title")
      .eq("id", submission.assessment_id)
      .single()
  ]);

  if (casesError) throw casesError;
  if (assessmentError) throw assessmentError;

  if (!cases?.length) {
    throw new Error("This programming assessment has no test cases.");
  }

  const [
    { data: expectedRows, error: expectedError },
    rulesByKey
  ] = await Promise.all([
    supabase
      .from("coding_expected_outputs")
      .select("test_case_id,expected_output")
      .in("test_case_id", cases.map((c) => c.id)),

    loadExecutionRules(submission.assessment_id)
  ]);

  if (expectedError) throw expectedError;

  const expectedByCase = new Map(
    (expectedRows || []).map((row) => [
      row.test_case_id,
      row.expected_output
    ])
  );

  const results = [];
  let total = 0;
  let max = 0;

  for (const test of cases) {
    const maxPoints = Number(test.points || 0);
    max += maxPoints;

    let executionTimeMs = null;
    let expectedOutputSnapshot = "";

    try {
      const rule = resolveCaseExecutionRule(test, rulesByKey);

      const result = await runJava(
        submission.source_code,
        submission.source_filename,
        test.input_text || ""
      );

      executionTimeMs = result.elapsed;

      let evaluation;

      if (rule.executionMode === "expected_exception") {
        expectedOutputSnapshot =
          `Expected exception: ${rule.exceptionClass}`;

        if (result.kind === "exception") {
          if (result.exceptionClass === rule.exceptionClass) {
            evaluation = {
              isCorrect: true,
              score: 1,
              feedback: `Correct exception. Your program threw the expected ${result.exceptionClass}.`
            };
          } else {
            evaluation = {
              isCorrect: false,
              score: 0,
              feedback: `Wrong exception. Expected ${rule.exceptionClass} but the program threw ${result.exceptionClass}. Review your input validation and exception handling.`
            };
          }
        } else {
          evaluation = {
            isCorrect: false,
            score: 0,
            feedback: `Expected the program to throw ${rule.exceptionClass}, but it completed normally. Review the condition that should trigger this exception.`
          };
        }
      } else {
        if (result.kind === "exception") {
          throw new Error(
            `Unexpected Java exception: ${result.exceptionClass}${result.exceptionMessage ? `: ${result.exceptionMessage}` : ""}`
          );
        }

        const expectedOutput = expectedByCase.get(test.id);

        if (expectedOutput === undefined) {
          throw new Error(
            `Expected output is not ready for ${test.title}.`
          );
        }

        expectedOutputSnapshot = expectedOutput;

        evaluation = evaluateWithDyFAPA(
          expectedOutput,
          result.output
        );
      }

      const earned =
        Math.round(maxPoints * evaluation.score * 100) / 100;

      total += earned;

      const actualOutput =
        result.kind === "exception"
          ? `Exception: ${result.exceptionClass}${result.exceptionMessage ? `: ${result.exceptionMessage}` : ""}`
          : result.output;

      results.push({
        submission_id: submission.id,
        test_case_id: test.id,
        test_case_title: test.title,
        is_hidden: test.is_hidden,
        passed: evaluation.isCorrect,
        expected_output: expectedOutputSnapshot,
        actual_output: actualOutput.slice(0, MAX_OUTPUT_BYTES),
        execution_time_ms: executionTimeMs,
        earned_points: earned,
        max_points: maxPoints,
        feedback: evaluation.feedback
      });
    } catch (error) {
      results.push({
        submission_id: submission.id,
        test_case_id: test.id,
        test_case_title: test.title,
        is_hidden: test.is_hidden,
        passed: false,
        expected_output: expectedOutputSnapshot,
        actual_output: "",
        execution_time_ms: executionTimeMs,
        earned_points: 0,
        max_points: maxPoints,
        feedback: String(
          error.message || error
        ).slice(0, 5000)
      });
    }
  }

  // ----------------------------------------------------------
  // RAW SCORE AND FEEDBACK LEVEL
  // ----------------------------------------------------------

  const maxScore = Number(assessment.points ?? max);

  const rawScore =
    max > 0
      ? Math.round((total / max) * maxScore * 100) / 100
      : 0;

  // Use the actual test-case percentage, before any
  // repeat-attempt penalty is applied.
  const rawPercentage =
    max > 0
      ? (total / max) * 100
      : 0;

  const feedbackLevel = getFeedbackLevel(rawPercentage);

  // Every result from this attempt receives the same level.
  // The feedback text is generated only after all cases
  // have finished grading.

  const testCasesById = new Map(
    cases.map((test) => [test.id, test])
  );

  for (const result of results) {
    const testCase = testCasesById.get(result.test_case_id);

    result.feedback_level = feedbackLevel;

    result.feedback = buildLevelFeedback(
      result,
      testCase || {},
      feedbackLevel
    );
  }

  // Each submission has its own separate result rows.
  const { error: resultError } = await supabase
    .from("coding_test_results")
    .insert(results);

  if (resultError) throw resultError;

  // ----------------------------------------------------------
  // ATTEMPT PENALTY
  // ----------------------------------------------------------

  // The database assigns this multiplier when the attempt
  // is created. First attempt = 1.00, second = 0.90, etc.
  const multiplier = Math.max(
    0,
    Math.min(1, Number(submission.score_multiplier ?? 1))
  );

  const normalizedScore =
    Math.round(rawScore * multiplier * 100) / 100;

  const passedCount = results.filter(
    (result) => result.passed
  ).length;

  const failedCount = results.length - passedCount;

  const penaltyPercentage = Math.round(
    (1 - multiplier) * 100
  );

  const summary =
    `${passedCount} of ${results.length} test cases passed. ` +
    `${failedCount} failed. ` +
    `Raw score: ${rawScore}/${maxScore} (${rawPercentage.toFixed(1)}%). ` +
    `Feedback level: ${feedbackLevel}. ` +
    `Attempt ${submission.attempt_number} penalty: ${penaltyPercentage}%. ` +
    `Final score: ${normalizedScore}/${maxScore}.`;

  const { error: updateError } = await supabase
    .from("coding_submissions")
    .update({
      status: "graded",
      raw_score: rawScore,
      score_multiplier: multiplier,
      total_score: normalizedScore,
      max_score: maxScore,
      grade_label: `${normalizedScore}/${maxScore}`,
      summary_feedback: summary,
      graded_at: new Date().toISOString(),
      claimed_at: null
    })
    .eq("id", submission.id)
    .eq("status", "running");

  if (updateError) throw updateError;

  console.log(
    `Submission graded: ${submission.id} | ` +
    `Attempt ${submission.attempt_number} | ` +
    `Raw ${rawScore}/${maxScore} (${rawPercentage.toFixed(1)}%) | ` +
    `Feedback Level ${feedbackLevel} | ` +
    `Final ${normalizedScore}/${maxScore}`
  );
}

// ------------------------------------------------------------
// EDUCATOR REFERENCE GENERATION
// ------------------------------------------------------------

async function processReferenceBatch() {
  const { data: jobs, error } = await supabase.rpc(
    "claim_reference_run_jobs",
    { batch_size: 1 }
  );

  if (error) throw error;

  for (const job of jobs || []) {
    try {
      const now = new Date().toISOString();

      const { error: referenceStartError } = await supabase
        .from("coding_reference_solutions")
        .update({
          execution_status: "running",
          last_execution_error: "",
          updated_at: now
        })
        .eq("assessment_id", job.assessment_id);

      if (referenceStartError) throw referenceStartError;

      const [
        { data: reference, error: referenceError },
        { data: cases, error: casesError },
        rulesByKey
      ] = await Promise.all([
        supabase
          .from("coding_reference_solutions")
          .select("solution_code,source_filename")
          .eq("assessment_id", job.assessment_id)
          .single(),

        supabase
          .from("coding_test_cases")
          .select("id,title,input_text,input_metadata,position")
          .eq("assessment_id", job.assessment_id)
          .order("position"),

        loadExecutionRules(job.assessment_id)
      ]);

      if (referenceError) throw referenceError;
      if (casesError) throw casesError;

      if (!reference?.solution_code?.trim()) {
        throw new Error(
          "Add a reference Java solution before running reference generation."
        );
      }

      if (!cases?.length) {
        throw new Error(
          "No Auto-JAT test cases were saved for this question."
        );
      }

      const caseIds = cases.map((test) => test.id);

      // Clear old reference outcomes.
      const [
        { error: clearOutputsError },
        { error: clearExceptionsError }
      ] = await Promise.all([
        supabase
          .from("coding_expected_outputs")
          .delete()
          .in("test_case_id", caseIds),

        supabase
          .from("coding_reference_exceptions")
          .delete()
          .in("test_case_id", caseIds)
      ]);

      if (clearOutputsError) throw clearOutputsError;
      if (clearExceptionsError) throw clearExceptionsError;

      const { error: resetCasesError } = await supabase
        .from("coding_test_cases")
        .update({
          reference_status: "pending",
          reference_error: "",
          reference_executed_at: null
        })
        .in("id", caseIds);

      if (resetCasesError) throw resetCasesError;

      const failures = [];
      let completed = 0;

      for (const test of cases) {
        const { error: markRunningError } = await supabase
          .from("coding_test_cases")
          .update({
            reference_status: "running",
            reference_error: "",
            reference_executed_at: null
          })
          .eq("id", test.id);

        if (markRunningError) throw markRunningError;

        try {
          const rule = resolveCaseExecutionRule(
            test,
            rulesByKey
          );

          const run = await runJava(
            reference.solution_code,
            reference.source_filename,
            test.input_text || ""
          );

          const finishedAt = new Date().toISOString();

          if (rule.executionMode === "expected_exception") {
            if (run.kind !== "exception") {
              throw new Error(
                `Expected reference solution to throw ${rule.exceptionClass}, but it completed normally.`
              );
            }

            if (run.exceptionClass !== rule.exceptionClass) {
              throw new Error(
                `Reference solution threw ${run.exceptionClass}, but the configured exception is ${rule.exceptionClass}.`
              );
            }

            const { error: exceptionError } = await supabase
              .from("coding_reference_exceptions")
              .upsert({
                test_case_id: test.id,
                exception_class: run.exceptionClass,
                exception_message: run.exceptionMessage || "",
                created_at: finishedAt
              }, {
                onConflict: "test_case_id"
              });

            if (exceptionError) throw exceptionError;
          } else {
            if (run.kind === "exception") {
              throw new Error(
                `Unexpected exception in reference solution: ${run.exceptionClass}${run.exceptionMessage ? `: ${run.exceptionMessage}` : ""}`
              );
            }

            const { error: outputError } = await supabase
              .from("coding_expected_outputs")
              .upsert({
                test_case_id: test.id,
                expected_output: run.output,
                updated_at: finishedAt
              }, {
                onConflict: "test_case_id"
              });

            if (outputError) throw outputError;
          }

          const { error: caseUpdateError } = await supabase
            .from("coding_test_cases")
            .update({
              reference_status: "ready",
              reference_error: "",
              reference_executed_at: finishedAt
            })
            .eq("id", test.id);

          if (caseUpdateError) throw caseUpdateError;

          completed += 1;

          console.log(
            rule.executionMode === "expected_exception"
              ? `Reference exception verified: ${job.assessment_id} · ${test.title} · ${rule.exceptionClass} (${completed}/${cases.length}).`
              : `Reference output generated: ${job.assessment_id} · ${test.title} (${completed}/${cases.length}).`
          );
        } catch (caseError) {
          const message = String(
            caseError?.message || caseError
          ).slice(0, 4000);

          failures.push({
            title: test.title,
            position: test.position,
            message
          });

          const { error: failUpdateError } = await supabase
            .from("coding_test_cases")
            .update({
              reference_status: "failed",
              reference_error: message,
              reference_executed_at: new Date().toISOString()
            })
            .eq("id", test.id);

          if (failUpdateError) throw failUpdateError;

          console.error(
            `Reference execution failed: ${job.assessment_id} · ${test.title}: ${message}`
          );
        }

        // Keep the job heartbeat current.
        const { error: heartbeatError } = await supabase
          .from("coding_reference_run_jobs")
          .update({
            started_at: new Date().toISOString()
          })
          .eq("id", job.id)
          .eq("status", "running");

        if (heartbeatError) throw heartbeatError;
      }

      const finishedAt = new Date().toISOString();

      if (failures.length) {
        const summary =
          `${completed} of ${cases.length} test cases generated. ` +
          `${failures.length} failed: ` +
          failures
            .map((f) => `#${f.position} ${f.title}: ${f.message}`)
            .join(" | ");

        const [
          { error: refFailError },
          { error: jobFailError }
        ] = await Promise.all([
          supabase
            .from("coding_reference_solutions")
            .update({
              execution_status: "failed",
              last_execution_error: summary.slice(0, 5000),
              updated_at: finishedAt
            })
            .eq("assessment_id", job.assessment_id),

          supabase
            .from("coding_reference_run_jobs")
            .update({
              status: "failed",
              error_message: summary.slice(0, 5000),
              completed_at: finishedAt
            })
            .eq("id", job.id)
        ]);

        if (refFailError) throw refFailError;
        if (jobFailError) throw jobFailError;

        console.error(
          `Reference generation incomplete for ${job.assessment_id}: ${summary}`
        );
      } else {
        const [
          { error: referenceUpdateError },
          { error: jobUpdateError }
        ] = await Promise.all([
          supabase
            .from("coding_reference_solutions")
            .update({
              execution_status: "ready",
              last_execution_error: "",
              updated_at: finishedAt
            })
            .eq("assessment_id", job.assessment_id),

          supabase
            .from("coding_reference_run_jobs")
            .update({
              status: "ready",
              error_message: "",
              completed_at: finishedAt
            })
            .eq("id", job.id)
        ]);

        if (referenceUpdateError) throw referenceUpdateError;
        if (jobUpdateError) throw jobUpdateError;

        console.log(
          `Reference outcomes generated for assessment ${job.assessment_id} (${completed}/${cases.length} cases).`
        );
      }
    } catch (error) {
      const message = String(
        error?.message || error
      ).slice(0, 5000);

      console.error(
        `Reference job failed for ${job.assessment_id}:`,
        message
      );

      const finishedAt = new Date().toISOString();

      await Promise.all([
        supabase
          .from("coding_reference_solutions")
          .update({
            execution_status: "failed",
            last_execution_error: message,
            updated_at: finishedAt
          })
          .eq("assessment_id", job.assessment_id),

        supabase
          .from("coding_reference_run_jobs")
          .update({
            status: "failed",
            error_message: message,
            completed_at: finishedAt
          })
          .eq("id", job.id),

        supabase
          .from("coding_test_cases")
          .update({
            reference_status: "failed",
            reference_error: `Reference batch stopped: ${message}`,
            reference_executed_at: finishedAt
          })
          .eq("assessment_id", job.assessment_id)
          .in("reference_status", ["pending", "running"])
      ]);
    }
  }

  return jobs?.length || 0;
}

// ------------------------------------------------------------
// STUDENT SUBMISSION QUEUE
// ------------------------------------------------------------

async function processBatch() {
  const { data: jobs, error } = await supabase.rpc(
    "claim_coding_submissions",
    { batch_size: BATCH_SIZE }
  );

  if (error) throw error;

  for (const job of jobs || []) {
    try {
      await gradeSubmission(job);
    } catch (err) {
      console.error(
        `Grading failed for ${job.id}:`,
        err.message || err
      );

      await supabase
        .from("coding_submissions")
        .update({
          status: "failed",
          summary_feedback: String(
            err.message || err
          ).slice(0, 5000),
          graded_at: new Date().toISOString(),
          claimed_at: null
        })
        .eq("id", job.id)
        .eq("status", "running");
    }
  }

  return jobs?.length || 0;
}

// ------------------------------------------------------------
// WORKER STARTUP AND POLLING
// ------------------------------------------------------------

console.log(
  "Eduvia APAS grading worker started. Java execution is running directly through Node.js (local testing mode)."
);

let stopping = false;

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopping = true;
  });
}

async function pollQueue(label, handler) {
  try {
    return await handler();
  } catch (error) {
    const message = String(error?.message || error);

    console.error(`${label} polling failed: ${message}`);

    if (/permission denied for function/i.test(message)) {
      console.error(
        "Apply 202611250004_repair_assignment_permissions.sql and verify grading-worker/.env contains the Supabase service-role secret (not the VITE anon/publishable key). Restart the worker after changing the key."
      );
    }

    return 0;
  }
}

while (!stopping) {
  const [count, referenceCount] = await Promise.all([
    pollQueue(
      "Student submission queue (claim_coding_submissions)",
      processBatch
    ),

    pollQueue(
      "Educator reference queue (claim_reference_run_jobs)",
      processReferenceBatch
    )
  ]);

  if (count) {
    console.log(`Claimed ${count} student submission(s).`);
  }

  if (referenceCount) {
    console.log(
      `Claimed ${referenceCount} educator reference run(s).`
    );
  }

  await new Promise((resolve) => setTimeout(resolve, POLL_MS));
}

console.log("Worker stopped.");
