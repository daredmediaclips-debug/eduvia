
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase.js";
import {
  FUNCTIONAL_TDG_OPTIONS,
  STRUCTURAL_TDG_OPTIONS,
  emptyVariable,
  conditionSet,
  validateVariable,
  generateFunctionalCases,
  generateStructuralCases,
} from "./autoJat.js";
import "./course-assignments.css";

const TYPES = [
  {
    id: "multiple_choice",
    label: "Multiple choice",
    description: "A question with selectable answer options.",
    icon: "☷",
  },
  {
    id: "essay",
    label: "Essay",
    description: "A long-form written response.",
    icon: "¶",
  },
  {
    id: "others",
    label: "Others",
    description: "Short answer or another written response.",
    icon: "✎",
  },
  {
    id: "programming",
    label: "Programming question",
    description:
      "Java coding question with Auto-JAT tests and automated grading.",
    icon: "{ }",
  },
];

const JAVA_EXCEPTIONS = [
  [
    "java.util.InputMismatchException",
    "InputMismatchException — invalid input type",
  ],
  [
    "java.lang.NumberFormatException",
    "NumberFormatException — invalid number",
  ],
  [
    "java.lang.IllegalArgumentException",
    "IllegalArgumentException — invalid argument",
  ],
  [
    "java.lang.IndexOutOfBoundsException",
    "IndexOutOfBoundsException — index out of range",
  ],
  [
    "java.lang.ArrayIndexOutOfBoundsException",
    "ArrayIndexOutOfBoundsException — array index out of range",
  ],
  [
    "java.lang.StringIndexOutOfBoundsException",
    "StringIndexOutOfBoundsException — string index out of range",
  ],
  [
    "java.lang.ArithmeticException",
    "ArithmeticException — arithmetic error",
  ],
  [
    "java.lang.NullPointerException",
    "NullPointerException — null reference",
  ],
  [
    "java.util.NoSuchElementException",
    "NoSuchElementException — missing input or element",
  ],
  [
    "java.lang.IllegalStateException",
    "IllegalStateException — invalid program state",
  ],
  [
    "java.lang.UnsupportedOperationException",
    "UnsupportedOperationException — unsupported operation",
  ],
  [
    "java.lang.ClassCastException",
    "ClassCastException — invalid type conversion",
  ],
  [
    "java.lang.RuntimeException",
    "RuntimeException — general runtime exception",
  ],
];

const executionRuleKey = (variable, condition) =>
  JSON.stringify([variable, condition]);

const defaultExecutionRule = {
  mode: "normal",
  exceptionClass: "",
};

const blankDecision = (id = Date.now()) => ({
  id,
  name: "Decision 1",
  conditions: [
    {
      id: `${id}-c1`,
      inputName: "",
      operator: ">",
      compareValue: "",
    },
  ],
});

const errorText = (error) =>
  error?.message || "Something went wrong. Please try again.";

const toLocalDate = (value) =>
  value ? new Date(value).toLocaleString() : "No due date";

const dueTone = (dueAt, now = Date.now()) => {
  if (!dueAt) return { tone: "green", label: "No due date" };

  const remaining = new Date(dueAt).getTime() - now;

  if (remaining <= 0) return { tone: "red", label: "Due / overdue" };

  if (remaining <= 48 * 60 * 60 * 1000) {
    return {
      tone: "yellow",
      label: `${Math.max(1, Math.ceil(remaining / 3600000))} hours left`,
    };
  }

  return { tone: "green", label: "Not yet due" };
};

const isLoopStructure = (value) =>
  value?.toLowerCase().includes("loop");

const isSelectionStructure = (value) =>
  value?.toLowerCase().includes("selection control structure");

const emptyDetail = () => ({
  questions: [],
  cases: [],
  expected: {},
  exceptions: {},
  savedExecutionRules: [],
  settings: null,
  job: null,
  reference: null,
  submissions: [],
  attempts: [],
  answerKey: null,
});

export default function CourseAssignments({
  course,
  role,
  user,
  notify,
}) {
  const isEducator = role === "Educator" || role === "Admin";

  const [folders, setFolders] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clockNow, setClockNow] = useState(Date.now());
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(emptyDetail);

  const [gradeForms, setGradeForms] = useState({});
  const [folderName, setFolderName] = useState("");
  const [addingFolder, setAddingFolder] = useState(false);

  const [showWizard, setShowWizard] = useState(false);
  const [wizardStep, setWizardStep] = useState("type");
  const [assignmentType, setAssignmentType] = useState("programming");

  const [folderId, setFolderId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [points, setPoints] = useState("100");

  const [questionText, setQuestionText] = useState("");
  const [options, setOptions] = useState(["", "", "", ""]);
  const [correctOption, setCorrectOption] = useState("0");

  const [functionalTDG, setFunctionalTDG] = useState(
    "General (Sequential)"
  );
  const [structuralTDG, setStructuralTDG] = useState("None");
  const [tdgSet, setTdgSet] = useState(false);
  const [activeConfigure, setActiveConfigure] = useState("");

  const [inputCount, setInputCount] = useState(2);
  const [outputCount, setOutputCount] = useState(1);
  const [maxAttempts, setMaxAttempts] = useState(2);

  const [variables, setVariables] = useState([
    emptyVariable(0),
    emptyVariable(1),
  ]);

  const [variablesReady, setVariablesReady] = useState(false);
  const [structuralReady, setStructuralReady] = useState(false);

  const [decisions, setDecisions] = useState([blankDecision(1)]);

  const [loopConfig, setLoopConfig] = useState({
    inputName: "",
    maxIterations: 5,
    sequence: "NOT_INVOLVE_FIRST_IN_SEQUENCE",
  });

  const [generatedCases, setGeneratedCases] = useState([]);

  const [referenceCode, setReferenceCode] = useState(
    "public class Main {\n    public static void main(String[] args) {\n        // Write your solution here\n    }\n}"
  );

  const [referenceFilename, setReferenceFilename] =
    useState("Main.java");

  const [referenceInputMode, setReferenceInputMode] =
    useState("editor");

  const [studentCode, setStudentCode] = useState("");
  const [studentFilename, setStudentFilename] = useState("Main.java");
  const [genericAnswer, setGenericAnswer] = useState("");

  const [aiFeedbackState, setAiFeedbackState] = useState({});

  // Maps [input variable, condition] to its expected execution behaviour.
  const [executionRules, setExecutionRules] = useState({});

  const loadData = useCallback(async () => {
    if (!course?.groupId) return;

    setLoading(true);
    setError("");

    try {
      const [folderRes, itemRes] = await Promise.all([
        supabase
          .from("assignment_folders")
          .select("id, name, created_at")
          .eq("course_group_id", course.groupId)
          .order("created_at", { ascending: true }),

        supabase
          .from("assessments")
          .select(
            "id, folder_id, title, instructions, kind, status, points, opens_at, due_at, created_at, assessment_mode, assignment_type"
          )
          .eq("course_group_id", course.groupId)
          .order("created_at", { ascending: false }),
      ]);

      if (folderRes.error) throw folderRes.error;
      if (itemRes.error) throw itemRes.error;

      setFolders(folderRes.data || []);

      setItems(
        isEducator
          ? itemRes.data || []
          : (itemRes.data || []).filter(
              (assessment) => assessment.status === "published"
            )
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [course?.groupId, isEducator]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const timer = window.setInterval(
      () => setClockNow(Date.now()),
      60000
    );

    return () => window.clearInterval(timer);
  }, []);

  // Keep educator reference execution status current.
  useEffect(() => {
    if (
      !selected?.id ||
      !isEducator ||
      !["queued", "running"].includes(detail.job?.status)
    ) {
      return undefined;
    }

    let cancelled = false;

    const refreshReference = async () => {
      const [
        { data: job, error: jobError },
        { data: cases, error: casesError },
      ] = await Promise.all([
        supabase
          .from("coding_reference_run_jobs")
          .select("id, status, error_message, created_at, completed_at")
          .eq("assessment_id", selected.id)
          .maybeSingle(),

        supabase
          .from("coding_test_cases")
          .select(
            "id, position, title, input_text, points, is_hidden, category, input_metadata, reference_status, reference_error, reference_executed_at"
          )
          .eq("assessment_id", selected.id)
          .order("position"),
      ]);

      if (cancelled || jobError || casesError) return;

      const caseIds = (cases || []).map((row) => row.id);

      let expectedRows = [];
      let exceptionRows = [];

      if (caseIds.length) {
        const [outputsRes, exceptionsRes] = await Promise.all([
          supabase
            .from("coding_expected_outputs")
            .select("test_case_id, expected_output")
            .in("test_case_id", caseIds),

          supabase
            .from("coding_reference_exceptions")
            .select(
              "test_case_id, exception_class, exception_message"
            )
            .in("test_case_id", caseIds),
        ]);

        if (
          cancelled ||
          outputsRes.error ||
          exceptionsRes.error
        ) {
          return;
        }

        expectedRows = outputsRes.data || [];
        exceptionRows = exceptionsRes.data || [];
      }

      if (cancelled) return;

      setDetail((prev) => ({
        ...prev,
        job,
        cases: cases || [],
        expected: Object.fromEntries(
          expectedRows.map((row) => [
            row.test_case_id,
            row.expected_output,
          ])
        ),
        exceptions: Object.fromEntries(
          exceptionRows.map((row) => [
            row.test_case_id,
            {
              exceptionClass: row.exception_class,
              exceptionMessage: row.exception_message || "",
            },
          ])
        ),
      }));
    };

    refreshReference();

    const timer = window.setInterval(refreshReference, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selected?.id, isEducator, detail.job?.status]);

  const resetWizard = () => {
    setWizardStep("type");
    setAssignmentType("programming");
    setFolderId("");
    setTitle("");
    setDescription("");
    setDueAt("");
    setPoints("100");

    setQuestionText("");
    setOptions(["", "", "", ""]);
    setCorrectOption("0");

    setFunctionalTDG("General (Sequential)");
    setStructuralTDG("None");
    setTdgSet(false);
    setActiveConfigure("");

    setInputCount(2);
    setOutputCount(1);
    setMaxAttempts(2);

    setVariables([emptyVariable(0), emptyVariable(1)]);
    setVariablesReady(false);
    setStructuralReady(false);

    setDecisions([blankDecision(1)]);

    setLoopConfig({
      inputName: "",
      maxIterations: 5,
      sequence: "NOT_INVOLVE_FIRST_IN_SEQUENCE",
    });

    setGeneratedCases([]);

    setReferenceCode(
      "public class Main {\n    public static void main(String[] args) {\n        // Write your solution here\n    }\n}"
    );

    setReferenceFilename("Main.java");
    setReferenceInputMode("editor");

    setExecutionRules({});
  };

  const openCreate = () => {
    resetWizard();
    setError("");
    setShowWizard(true);
  };

  const createFolder = async (event) => {
    event?.preventDefault();

    if (!folderName.trim() || !user?.id) return;

    setSaving(true);
    setError("");

    const { data, error: insertError } = await supabase
      .from("assignment_folders")
      .insert({
        course_group_id: course.groupId,
        created_by: user.id,
        name: folderName.trim(),
      })
      .select("id, name, created_at")
      .single();

    setSaving(false);

    if (insertError) {
      setError(errorText(insertError));
      return;
    }

    setFolders((prev) => [...prev, data]);
    setFolderName("");
    setAddingFolder(false);

    notify?.("Assignment folder created.");
  };

  const loadDetail = async (assessment) => {
    setSelected(assessment);
    setError("");
    setGenericAnswer("");
    setStudentCode("");

    try {
      const questionRes = await supabase
        .from("assessment_questions")
        .select(
          "id, position, question_text, question_type, options, points"
        )
        .eq("assessment_id", assessment.id)
        .order("position");

      if (questionRes.error) throw questionRes.error;

      const isProgramming =
        assessment.assignment_type === "programming" ||
        assessment.assessment_mode === "programming";

      if (isProgramming) {
        const [
          settingsRes,
          caseRes,
          jobRes,
          subRes,
          mySubRes,
          referenceRes,
        ] = await Promise.all([
          supabase
            .from("programming_assessment_settings")
            .select(
              "starter_code, max_attempts, functional_tdg, structural_tdg, schema_config"
            )
            .eq("assessment_id", assessment.id)
            .maybeSingle(),

          supabase
            .from("coding_test_cases")
            .select(
              "id, position, title, input_text, points, is_hidden, category, input_metadata, reference_status, reference_error, reference_executed_at"
            )
            .eq("assessment_id", assessment.id)
            .order("position"),

          supabase
            .from("coding_reference_run_jobs")
            .select(
              "id, status, error_message, created_at, completed_at"
            )
            .eq("assessment_id", assessment.id)
            .maybeSingle(),

          supabase
            .from("coding_submissions")
            .select(
             "id, student_id, attempt_number, status, total_score, max_score, raw_score, score_multiplier, first_attempt_at, source_code, submitted_at, graded_at, coding_test_results(id, test_case_id, test_case_title, is_hidden, passed, expected_output, actual_output, earned_points, max_points, feedback)"
             )
            .eq("assessment_id", assessment.id)
            .order("submitted_at", { ascending: false }),

          supabase
            .from("coding_submissions")
            .select(
              "id, student_id, attempt_number, status, total_score, max_score, raw_score, score_multiplier, first_attempt_at, source_code, submitted_at, graded_at, coding_test_results(id, test_case_id, test_case_title, is_hidden, passed, expected_output, actual_output, earned_points, max_points, feedback)"
            )
            .eq("assessment_id", assessment.id)
            .eq("student_id", user.id)
            .order("submitted_at", { ascending: false }),

          isEducator
            ? supabase
                .from("coding_reference_solutions")
                .select(
                  "solution_code, source_filename, execution_status, last_execution_error"
                )
                .eq("assessment_id", assessment.id)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
        ]);

        if (settingsRes.error) throw settingsRes.error;
        if (caseRes.error) throw caseRes.error;

        if (jobRes.error && jobRes.error.code !== "PGRST116") {
          throw jobRes.error;
        }

        if (subRes.error) throw subRes.error;
        if (mySubRes.error) throw mySubRes.error;
        if (referenceRes.error) throw referenceRes.error;

        const caseRows = caseRes.data || [];
        const caseIds = caseRows.map((row) => row.id);

        let expected = {};
        let exceptions = {};
        let savedExecutionRules = [];

        if (isEducator) {
          const [expectedRes, rulesRes, exceptionsRes] =
            await Promise.all([
              caseIds.length
                ? supabase
                    .from("coding_expected_outputs")
                    .select("test_case_id, expected_output")
                    .in("test_case_id", caseIds)
                : Promise.resolve({ data: [], error: null }),

              supabase
                .from("coding_execution_rules")
                .select(
                  "input_variable, condition_key, execution_mode, exception_class"
                )
                .eq("assessment_id", assessment.id),

              caseIds.length
                ? supabase
                    .from("coding_reference_exceptions")
                    .select(
                      "test_case_id, exception_class, exception_message"
                    )
                    .in("test_case_id", caseIds)
                : Promise.resolve({ data: [], error: null }),
            ]);

          if (expectedRes.error) throw expectedRes.error;
          if (rulesRes.error) throw rulesRes.error;
          if (exceptionsRes.error) throw exceptionsRes.error;

          expected = Object.fromEntries(
            (expectedRes.data || []).map((row) => [
              row.test_case_id,
              row.expected_output,
            ])
          );

          savedExecutionRules = rulesRes.data || [];

          exceptions = Object.fromEntries(
            (exceptionsRes.data || []).map((row) => [
              row.test_case_id,
              {
                exceptionClass: row.exception_class,
                exceptionMessage: row.exception_message || "",
              },
            ])
          );
        }

        setDetail({
          questions: questionRes.data || [],
          cases: caseRows,
          expected,
          exceptions,
          savedExecutionRules,
          settings: settingsRes.data,
          job: jobRes.data,
          reference: referenceRes.data,
          submissions: isEducator
            ? subRes.data || []
            : mySubRes.data || [],
          attempts: [],
          answerKey: null,
        });

        if (isEducator && referenceRes.data) {
          setReferenceCode(referenceRes.data.solution_code || "");
          setReferenceFilename(
            referenceRes.data.source_filename || "Main.java"
          );
          setReferenceInputMode("editor");
        }

        if (!isEducator && settingsRes.data?.starter_code) {
          setStudentCode(settingsRes.data.starter_code);
        }
      } else {
        const [attemptRes, keyRes] = await Promise.all([
          supabase
            .from("assessment_attempts")
            .select(
              "id, student_id, answers, score, feedback, submitted_at, created_at, graded_by"
            )
            .eq("assessment_id", assessment.id)
            .order("created_at", { ascending: false }),

          isEducator && questionRes.data?.[0]?.id
            ? supabase
                .from("assessment_question_keys")
                .select("answer_key")
                .eq("question_id", questionRes.data[0].id)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
        ]);

        if (attemptRes.error) throw attemptRes.error;
        if (keyRes.error) throw keyRes.error;

        const rows = isEducator
          ? attemptRes.data || []
          : (attemptRes.data || []).filter(
              (attempt) => attempt.student_id === user.id
            );

        setDetail({
          ...emptyDetail(),
          questions: questionRes.data || [],
          attempts: rows,
          answerKey: keyRes.data?.answer_key || null,
        });

        if (
          !isEducator &&
          rows[0]?.answers &&
          questionRes.data?.[0]?.id
        ) {
          const savedAnswer = rows[0].answers[questionRes.data[0].id];

          setGenericAnswer(
            savedAnswer == null ? "" : String(savedAnswer)
          );
        }
      }
    } catch (err) {
      setError(errorText(err));
    }
  };

  const startQuestionWizard = () => {
    setWizardStep("details");
  };

  const saveGenericQuestion = async (event) => {
    event.preventDefault();

    if (!title.trim() || !questionText.trim() || !user?.id) return;

    if (
      assignmentType === "multiple_choice" &&
      (
        options.filter((option) => option.trim()).length < 2 ||
        !options[Number(correctOption)]?.trim()
      )
    ) {
      setError(
        "Add at least two answer choices and select the correct answer."
      );
      return;
    }

    setSaving(true);
    setError("");

    let assessmentId = null;

    try {
      const { data: assessment, error: aError } = await supabase
        .from("assessments")
        .insert({
          course_group_id: course.groupId,
          created_by: user.id,
          folder_id: folderId || null,
          title: title.trim(),
          instructions: description.trim(),
          kind: "assignment",
          status: "draft",
          points: Math.max(0, Number(points) || 0),
          due_at: dueAt ? new Date(dueAt).toISOString() : null,
          assessment_mode: "standard",
          assignment_type: assignmentType,
        })
        .select("id")
        .single();

      if (aError) throw aError;

      assessmentId = assessment.id;

      const questionType =
        assignmentType === "multiple_choice"
          ? "multiple_choice"
          : assignmentType === "essay"
            ? "essay"
            : "short_answer";

      const cleanOptions =
        assignmentType === "multiple_choice"
          ? options.filter((option) => option.trim())
          : [];

      const { data: question, error: qError } = await supabase
        .from("assessment_questions")
        .insert({
          assessment_id: assessmentId,
          position: 1,
          question_text: questionText.trim(),
          question_type: questionType,
          options: cleanOptions,
          points: Math.max(0, Number(points) || 0),
          answer_key: null,
        })
        .select("id")
        .single();

      if (qError) throw qError;

      if (assignmentType === "multiple_choice") {
        const correctText = options[Number(correctOption)];

        const { error: keyError } = await supabase
          .from("assessment_question_keys")
          .insert({
            question_id: question.id,
            answer_key: { correct: correctText },
          });

        if (keyError) throw keyError;
      }

      setShowWizard(false);

      await loadData();

      await loadDetail({
        id: assessmentId,
        title,
        instructions: description,
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        points,
        status: "draft",
        assignment_type: assignmentType,
        folder_id: folderId,
      });

      notify?.("Question saved as a draft in this course.");
    } catch (err) {
      if (assessmentId) {
        await supabase
          .from("assessments")
          .delete()
          .eq("id", assessmentId);
      }

      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const changeVariable = (index, patch) => {
    setVariables((prev) =>
      prev.map((row, i) =>
        i === index ? { ...row, ...patch } : row
      )
    );

    setVariablesReady(false);
    setGeneratedCases([]);
  };

  const changeExecutionRule = (variable, condition, patch) => {
    const key = executionRuleKey(variable, condition);

    setExecutionRules((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] || defaultExecutionRule),
        ...patch,
      },
    }));

    setGeneratedCases([]);
  };

  const changeLoopConfig = (patch) => {
    setLoopConfig((prev) => ({ ...prev, ...patch }));
    setVariablesReady(false);
    setStructuralReady(false);
    setGeneratedCases([]);
  };

  const configureFunctional = () => {
    setVariables((prev) =>
      Array.from(
        { length: inputCount },
        (_, i) => prev[i] || emptyVariable(i)
      )
    );

    setVariablesReady(false);
    setActiveConfigure("functional");
  };

  const saveFunctionalConfig = () => {
    const rows = Array.from(
      { length: inputCount },
      (_, i) => variables[i] || emptyVariable(i)
    );

    const firstError = rows.map(validateVariable).find(Boolean);

    if (firstError) {
      setError(firstError);
      return;
    }

    if (
      rows.some(
        (row) =>
          Number(String(row.relation).replace("output ", "")) >
          outputCount
      )
    ) {
      setError(
        "An input variable is linked to an output variable that is outside the current output count. Update the relation or increase the output count."
      );
      return;
    }

    if (
      isLoopStructure(functionalTDG) &&
      (
        !loopConfig.inputName ||
        !rows.some((variable) => variable.name === loopConfig.inputName)
      )
    ) {
      setError(
        "Choose the loop variable input before saving this functional TDG configuration."
      );
      return;
    }

    if (
      isLoopStructure(functionalTDG) &&
      (
        !Number.isInteger(Number(loopConfig.maxIterations)) ||
        Number(loopConfig.maxIterations) < 1 ||
        Number(loopConfig.maxIterations) > 50
      )
    ) {
      setError(
        "Set the loop iteration limit between 1 and 50."
      );
      return;
    }

    setVariables(rows);
    setVariablesReady(true);
    setError("");
    setActiveConfigure("");
  };

  const saveStructuralConfig = () => {
    if (isSelectionStructure(structuralTDG)) {
      const invalidDecision = decisions.some((decision) =>
        (
          !decision.conditions.length ||
          decision.conditions.some((condition) =>
            (
              !condition.inputName ||
              !condition.operator ||
              condition.compareValue === "" ||
              (
                [">", ">=", "<", "<="].includes(condition.operator) &&
                !Number.isFinite(Number(condition.compareValue))
              )
            )
          )
        )
      );

      if (!decisions.length || invalidDecision) {
        setError(
          "Complete every selection decision condition before saving; numeric operators require a numeric comparison value."
        );
        return;
      }
    }

    if (
      isLoopStructure(structuralTDG) &&
      (
        !loopConfig.inputName ||
        !variables.some(
          (variable) => variable.name === loopConfig.inputName
        )
      )
    ) {
      setError("Choose an input variable for the loop condition.");
      return;
    }

    setStructuralReady(true);
    setActiveConfigure("");
    setError("");
  };

  const setTDG = () => {
    setTdgSet(true);
    setVariablesReady(false);
    setStructuralReady(structuralTDG === "None");
    setGeneratedCases([]);
    setError("");
  };

  const generateCases = () => {
    const needsSchema =
      functionalTDG !== "None" || structuralTDG !== "None";

    if (
      needsSchema &&
      (
        !variablesReady ||
        variables.some((variable) => validateVariable(variable))
      )
    ) {
      setError(
        "Configure and save every input variable before generating Auto-JAT data."
      );
      return;
    }

    if (structuralTDG !== "None" && !structuralReady) {
      setError(
        "Configure the selected structural test-data generation method first."
      );
      return;
    }

    try {
      const functional =
        functionalTDG === "None"
          ? []
          : generateFunctionalCases(variables, { functionalTDG });

      const structural =
        structuralTDG === "None"
          ? []
          : generateStructuralCases({
              structuralTDG,
              functionalCases: functional,
              schemaRows: variables,
              decisions,
              loopConfig,
            });

      const all = [...functional, ...structural].map(
        (testCase, index) => ({
          ...testCase,
          id: index + 1,
          title: testCase.title || `Test case ${index + 1}`,
        })
      );

      if (!all.length) {
        throw new Error(
          "Choose at least one functional or structural test-data generation method."
        );
      }

      // Check expected exception configurations before generating cases.
      for (const testCase of all) {
        const matchedRules = (testCase.inputs || []).map((input) => {
          return (
            executionRules[
              executionRuleKey(
                input.inputVariable,
                input.inputCondition
              )
            ] || defaultExecutionRule
          );
        });

        const missingException = matchedRules.some(
          (rule) =>
            rule.mode === "expected_exception" &&
            !rule.exceptionClass
        );

        if (missingException) {
          throw new Error(
            `Test case "${testCase.title}" uses an expected exception rule without a selected Java exception class. Select an exception class for every expected-exception condition.`
          );
        }

        const exceptionClasses = [
          ...new Set(
            matchedRules
              .filter(
                (rule) => rule.mode === "expected_exception"
              )
              .map((rule) => rule.exceptionClass)
              .filter(Boolean)
          ),
        ];

        if (exceptionClasses.length > 1) {
          throw new Error(
            `Test case "${testCase.title}" combines conflicting expected exceptions: ${exceptionClasses.join(", ")}. A generated test case can only expect one exception class.`
          );
        }
      }

      if (all.length > 1500) {
        throw new Error(
          "The selected functional and structural methods create more than 1,500 cases. Reduce the schema or simplify the selected strategies."
        );
      }

      setGeneratedCases(all);
      setWizardStep("reference");
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
  };

  const saveProgrammingQuestion = async () => {
    if (
      !title.trim() ||
      !referenceCode.trim() ||
      !generatedCases.length ||
      !user?.id
    ) {
      setError(
        "Add a title, generate test cases and provide the reference Java solution in the editor or by uploading a .java file."
      );
      return;
    }

    if (new Blob([referenceCode]).size > 65536) {
      setError("Reference Java source must be 64 KB or smaller.");
      return;
    }

    setSaving(true);
    setError("");

    let assessmentId = null;

    try {
      const totalPoints =
        generatedCases.reduce(
          (sum, testCase) =>
            sum + Math.max(0, Number(testCase.points) || 0),
          0
        ) || Math.max(0, Number(points) || 100);

      const { data: assessment, error: aError } = await supabase
        .from("assessments")
        .insert({
          course_group_id: course.groupId,
          created_by: user.id,
          folder_id: folderId || null,
          title: title.trim(),
          instructions: description.trim(),
          kind: "assignment",
          status: "draft",
          points: Math.max(0, Number(points) || totalPoints),
          due_at: dueAt ? new Date(dueAt).toISOString() : null,
          assessment_mode: "programming",
          assignment_type: "programming",
        })
        .select("id")
        .single();

      if (aError) throw aError;

      assessmentId = assessment.id;

      const { error: settingsError } = await supabase
        .from("programming_assessment_settings")
        .insert({
          assessment_id: assessmentId,
          language: "java",
          starter_code:
            "public class Main {\n    public static void main(String[] args) {\n        // Your solution\n    }\n}",
          max_attempts: Math.max(
            1,
            Math.min(20, Number(maxAttempts) || 1)
          ),
          allow_editor: true,
          allow_file_upload: true,
          functional_tdg: functionalTDG,
          structural_tdg: structuralTDG,
          schema_config: {
            inputCount,
            outputCount,
            maxAttempts,
            variables,
            decisions,
            loopConfig,
            executionRules,
          },
        });

      if (settingsError) throw settingsError;

      const caseRows = generatedCases.map((testCase, index) => ({
        assessment_id: assessmentId,
        position: index + 1,
        title: testCase.title || `Test case ${index + 1}`,
        input_text: testCase.input_text || "",
        expected_output: "",
        points: Math.max(0, Number(testCase.points ?? 1)),
        is_hidden: testCase.category === "structural",
        category: testCase.category,
        input_metadata: {
          ...(testCase.meta || {}),
          inputs: testCase.inputs || [],
        },
      }));

      const { error: casesError } = await supabase
        .from("coding_test_cases")
        .insert(caseRows);

      if (casesError) throw casesError;

      // Persist the execution rule for every configured variable condition.
      const executionRuleRows = variables.flatMap((row) =>
        conditionSet(row).map((condition) => {
          const rule =
            executionRules[
              executionRuleKey(row.name, condition)
            ] || defaultExecutionRule;

          return {
            assessment_id: assessmentId,
            input_variable: row.name,
            condition_key: condition,
            execution_mode: rule.mode || "normal",
            exception_class:
              rule.mode === "expected_exception"
                ? rule.exceptionClass
                : null,
          };
        })
      );

      if (executionRuleRows.length) {
        const { error: rulesError } = await supabase
          .from("coding_execution_rules")
          .insert(executionRuleRows);

        if (rulesError) throw rulesError;
      }

      const { error: referenceJobError } = await supabase.rpc(
        "queue_coding_reference_run",
        {
          p_assessment_id: assessmentId,
          p_solution_code: referenceCode,
          p_source_filename: referenceFilename || "Main.java",
        }
      );

      if (referenceJobError) throw referenceJobError;

      setShowWizard(false);
      setWizardStep("type");

      await loadData();

      const newItem = {
        id: assessmentId,
        folder_id: folderId || null,
        title: title.trim(),
        instructions: description.trim(),
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        points: Math.max(0, Number(points) || totalPoints),
        status: "draft",
        assignment_type: "programming",
        assessment_mode: "programming",
      };

      await loadDetail(newItem);

      notify?.(
        "Auto-JAT cases and execution rules saved. The Java grading worker is generating reference results."
      );
    } catch (err) {
      if (assessmentId) {
        await supabase
          .from("assessments")
          .delete()
          .eq("id", assessmentId);
      }

      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const rerunReferenceSolution = async () => {
    if (!selected || !referenceCode.trim()) return;

    if (new Blob([referenceCode]).size > 65536) {
      setError("Reference Java source must be 64 KB or smaller.");
      return;
    }

    setSaving(true);
    setError("");

    try {
      const { error: queueError } = await supabase.rpc(
        "queue_coding_reference_run",
        {
          p_assessment_id: selected.id,
          p_solution_code: referenceCode,
          p_source_filename: referenceFilename || "Main.java",
        }
      );

      if (queueError) throw queueError;

      notify?.("Reference Java execution has been queued again.");

      await loadDetail(selected);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const handleReferenceFile = async (event) => {
    const file = event.target.files?.[0];

    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".java")) {
      setError(
        "Please choose a Java source file with a .java extension."
      );
      event.target.value = "";
      return;
    }

    if (file.size > 65536) {
      setError("Reference Java source must be 64 KB or smaller.");
      event.target.value = "";
      return;
    }

    try {
      const source = await file.text();

      if (!source.trim()) {
        throw new Error("The selected Java file is empty.");
      }

      setReferenceCode(source);
      setReferenceFilename(file.name);
      setReferenceInputMode("upload");
      setError("");
    } catch (err) {
      setError(errorText(err));
    } finally {
      event.target.value = "";
    }
  };

  const deleteAssignment = async (assessment) => {
    if (!isEducator || !assessment?.id) return;

    const confirmed = window.confirm(
      `Delete "${assessment.title}"? This permanently removes the question, its Auto-JAT test cases, reference outputs, reference solution, and all student submissions and grades. This cannot be undone.`
    );

    if (!confirmed) return;

    setSaving(true);
    setError("");

    try {
      const { error: deleteError } = await supabase
        .from("assessments")
        .delete()
        .eq("id", assessment.id);

      if (deleteError) throw deleteError;

      if (selected?.id === assessment.id) {
        setSelected(null);
        setDetail(emptyDetail());
      }

      await loadData();

      notify?.(`“${assessment.title}” was deleted.`);
    } catch (err) {
      setError(
        `Could not delete this question: ${errorText(err)}`
      );
    } finally {
      setSaving(false);
    }
  };

  const publish = async (assessment) => {
    if (
      assessment.assignment_type === "programming" ||
      assessment.assessment_mode === "programming"
    ) {
      const [
        { data: job, error: jobError },
        { data: cases, error: casesError },
      ] = await Promise.all([
        supabase
          .from("coding_reference_run_jobs")
          .select("status, error_message")
          .eq("assessment_id", assessment.id)
          .maybeSingle(),

        supabase
          .from("coding_test_cases")
          .select(
            "id, position, title, reference_status, reference_error"
          )
          .eq("assessment_id", assessment.id)
          .order("position"),
      ]);

      if (jobError) {
        setError(errorText(jobError));
        return;
      }

      if (casesError) {
        setError(errorText(casesError));
        return;
      }

      if (job?.status !== "ready") {
        setError(
          job?.error_message ||
            "Reference solution is not ready. Run it against the generated test cases before publishing."
        );
        return;
      }

      const caseIds = (cases || []).map((test) => test.id);

      if (!caseIds.length) {
        setError(
          "This programming question has no generated test cases."
        );
        return;
      }

      // A completed test case can have either a normal expected output
      // or an expected exception record.
      const [outputsRes, exceptionsRes] = await Promise.all([
        supabase
          .from("coding_expected_outputs")
          .select("test_case_id")
          .in("test_case_id", caseIds),

        supabase
          .from("coding_reference_exceptions")
          .select("test_case_id")
          .in("test_case_id", caseIds),
      ]);

      if (outputsRes.error) {
        setError(errorText(outputsRes.error));
        return;
      }

      if (exceptionsRes.error) {
        setError(errorText(exceptionsRes.error));
        return;
      }

      const completedCaseIds = new Set([
        ...(outputsRes.data || []).map(
          (row) => row.test_case_id
        ),
        ...(exceptionsRes.data || []).map(
          (row) => row.test_case_id
        ),
      ]);

      const incomplete = (cases || []).filter(
        (test) =>
          test.reference_status !== "ready" ||
          !completedCaseIds.has(test.id)
      );

      if (incomplete.length) {
        setError(
          `Cannot publish yet. ${incomplete.length} test case(s) still need a completed expected output or expected exception: ${incomplete
            .map(
              (test) =>
                `#${test.position} ${test.title}`
            )
            .join(", ")}.`
        );
        return;
      }
    }

    setSaving(true);
    setError("");

    const { error: updateError } = await supabase
      .from("assessments")
      .update({ status: "published" })
      .eq("id", assessment.id);

    setSaving(false);

    if (updateError) {
      setError(errorText(updateError));
      return;
    }

    await loadData();
    await loadDetail({ ...assessment, status: "published" });

    notify?.("Assignment published to this course.");
  };
  const requestAiFeedback = async (resultId) => {
  const current = aiFeedbackState[resultId];

  // If feedback is already loaded, simply toggle its visibility.
  if (current?.feedback) {
    setAiFeedbackState((prev) => ({
      ...prev,
      [resultId]: {
        ...prev[resultId],
        open: !prev[resultId].open,
      },
    }));
    return;
  }

  setAiFeedbackState((prev) => ({
    ...prev,
    [resultId]: {
      loading: true,
      open: true,
      error: "",
      feedback: null,
    },
  }));

  try {
    const { data, error } = await supabase.functions.invoke(
      "apas-ai-feedback",
      {
        body: {
          test_result_id: resultId,
        },
      }
    );

    if (error) throw error;

    if (!data?.success || !data?.feedback) {
      throw new Error("The AI feedback service returned an invalid response.");
    }

    const normalizedFeedback = {
  ...data.feedback,

      hints: Array.isArray(data.feedback.hints)
        ? data.feedback.hints
        : typeof data.feedback.hints === "string"
          ? data.feedback.hints
              .split(/\n+/)
              .map((hint) => hint.trim())
              .filter(Boolean)
          : [],
    };

    setAiFeedbackState((prev) => ({
      ...prev,
      [resultId]: {
        loading: false,
        open: true,
        error: "",
        feedback: normalizedFeedback,
        feedbackLevel: data.feedback_level,
      },
    }));
  } catch (error) {
    setAiFeedbackState((prev) => ({
      ...prev,
      [resultId]: {
        loading: false,
        open: true,
        error: error.message || "Unable to generate AI feedback.",
        feedback: null,
      },
    }));
  }
};
  const submitStudentCode = async () => {
    if (!selected || !studentCode.trim()) return;

    if (new Blob([studentCode]).size > 65536) {
      setError("Java source must be 64 KB or smaller.");
      return;
    }

    setSaving(true);
    setError("");

    const { error: submitError } = await supabase
      .from("coding_submissions")
      .insert({
        assessment_id: selected.id,
        student_id: user.id,
        source_code: studentCode,
        source_filename: studentFilename,
        status: "queued",
      });

    setSaving(false);

    if (submitError) {
      setError(errorText(submitError));
      return;
    }

    setStudentCode("");
    await loadDetail(selected);

    notify?.("Your Java solution is queued for grading.");
  };

  const submitGenericAnswer = async () => {
    if (!selected || !detail.questions.length) return;

    const question = detail.questions[0];

    const answer =
      selected.assignment_type === "multiple_choice"
        ? genericAnswer
        : genericAnswer.trim();

    if (!answer) {
      setError("Enter your answer before submitting.");
      return;
    }

    setSaving(true);
    setError("");

    const { error: answerError } = await supabase
      .from("assessment_attempts")
      .insert({
        assessment_id: selected.id,
        student_id: user.id,
        answers: { [question.id]: answer },
        submitted_at: new Date().toISOString(),
      });

    setSaving(false);

    if (answerError) {
      setError(errorText(answerError));
      return;
    }

    await loadDetail(selected);

    notify?.("Your answer has been submitted.");
  };

  const gradeGenericAttempt = async (attempt) => {
    const form = gradeForms[attempt.id] || {
      score: attempt.score ?? "",
      feedback: attempt.feedback || "",
    };

    const score = Number(form.score);

    if (
      form.score === "" ||
      !Number.isFinite(score) ||
      score < 0 ||
      score > Number(selected?.points || 0)
    ) {
      setError(
        `Enter a mark between 0 and ${selected?.points || 0}.`
      );
      return;
    }

    setSaving(true);
    setError("");

    const { error: gradeError } = await supabase
      .from("assessment_attempts")
      .update({
        score,
        feedback: form.feedback || "",
        graded_by: user.id,
      })
      .eq("id", attempt.id);

    setSaving(false);

    if (gradeError) {
      setError(errorText(gradeError));
      return;
    }

    await loadDetail(selected);

    notify?.("Student response graded.");
  };

  const foldersWithItems = useMemo(
    () =>
      folders.map((folder) => ({
        ...folder,
        assignments: items.filter(
          (assessment) => assessment.folder_id === folder.id
        ),
      })),
    [folders, items]
  );

  const unfiled = items.filter((assessment) => !assessment.folder_id);

  const selectedType = TYPES.find(
    (type) => type.id === assignmentType
  );

  const isProgramming =
    selected &&
    (
      selected.assignment_type === "programming" ||
      selected.assessment_mode === "programming"
    );

  const AssignmentCard = ({ item }) => {
    const due = dueTone(item.due_at, clockNow);

    return (
      <article
        className={`ca-assignmentCard due-${due.tone}`}
        key={item.id}
      >
        <div className="ca-cardAccent" />

        <div className="ca-cardBody">
          <div className="ca-cardHeading">
            <h3>{item.title}</h3>
            <span className={`ca-status ${item.status}`}>
              {item.status}
            </span>
          </div>

          <p>
            {item.assignment_type === "programming"
              ? "Programming question · Java"
              : item.assignment_type === "multiple_choice"
                ? "Multiple choice"
                : item.assignment_type === "essay"
                  ? "Essay"
                  : "Other question"}
          </p>

          <div className="ca-cardMeta">
            <span>{toLocalDate(item.due_at)}</span>
            <span className={`ca-dueLabel ${due.tone}`}>
              {due.label}
            </span>
          </div>

          <div className="ca-cardActions">
            <button
              className="secondary"
              onClick={() => loadDetail(item)}
            >
              {isEducator ? "Manage question" : "Open question"}
            </button>

            {isEducator && item.status === "draft" && (
              <button
                className="primary"
                disabled={saving}
                onClick={() => publish(item)}
              >
                Publish
              </button>
            )}

            {isEducator && (
              <button
                className="ca-deleteButton"
                disabled={saving}
                onClick={() => deleteAssignment(item)}
                title="Delete question"
              >
                Delete
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

  if (!course?.groupId) {
    return (
      <div className="panel ca-empty">
        <h3>Course group unavailable</h3>
        <p>
          Select an assigned course group to manage its assignments.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="panel ca-empty">
        Loading course assignments…
      </div>
    );
  }

  return (
    <div className="ca-page">
      {error && (
        <div className="ca-error" role="alert">
          {error}
        </div>
      )}

      {!selected ? (
        <>
          <div className="ca-pageHeading">
            <div>
              <p className="date">
                {course.code} · {course.group}
              </p>
              <h2>Assignments</h2>
              <p className="muted">
                Organise questions into folders and assess student work
                for this course group.
              </p>
            </div>

            {isEducator && (
              <div className="ca-headingActions">
                <button
                  className="secondary"
                  onClick={() => setAddingFolder(true)}
                >
                  ＋ New folder
                </button>

                <button
                  className="primary"
                  onClick={openCreate}
                >
                  ＋ Add Assignment
                </button>
              </div>
            )}
          </div>

          {addingFolder && (
            <form
              className="ca-newFolder"
              onSubmit={createFolder}
            >
              <label>
                Folder name
                <input
                  autoFocus
                  value={folderName}
                  onChange={(event) =>
                    setFolderName(event.target.value)
                  }
                  placeholder="e.g. Programming fundamentals"
                  required
                  maxLength={120}
                />
              </label>

              <button
                className="primary"
                disabled={saving}
              >
                Create folder
              </button>

              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setAddingFolder(false);
                  setFolderName("");
                }}
              >
                Cancel
              </button>
            </form>
          )}

          <section className="ca-folderSection">
            <div className="ca-sectionTitle">
              <h3>Folders</h3>
              <span>{folders.length} folders</span>
            </div>

            {foldersWithItems.length ? (
              <div className="ca-folderGrid">
                {foldersWithItems.map((folder) => (
                  <div
                    className="ca-folderCard"
                    key={folder.id}
                  >
                    <div className="ca-folderHeader">
                      <div>
                        <span className="ca-folderIcon">📁</span>
                        <h4>{folder.name}</h4>
                      </div>

                      <span className="ca-count">
                        {folder.assignments.length} questions
                      </span>
                    </div>

                    <div className="ca-folderQuestions">
                      {folder.assignments.length ? (
                        folder.assignments.map((assessment) => (
                          <AssignmentCard
                            item={assessment}
                            key={assessment.id}
                          />
                        ))
                      ) : (
                        <p className="muted">
                          This folder is empty. Add an assignment and
                          place it here.
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="ca-empty panel">
                <p>
                  No folders yet. Create a folder to group related
                  questions.
                </p>
              </div>
            )}
          </section>

          <section className="ca-folderSection">
            <div className="ca-sectionTitle">
              <h3>
                {folders.length
                  ? "Unfiled assignments"
                  : "Assignments"}
              </h3>
              <span>{unfiled.length} questions</span>
            </div>

            {unfiled.length ? (
              <div className="ca-assignmentGrid">
                {unfiled.map((assessment) => (
                  <AssignmentCard
                    item={assessment}
                    key={assessment.id}
                  />
                ))}
              </div>
            ) : (
              <div className="panel ca-empty">
                <h3>No assignments yet</h3>
                <p>
                  {isEducator
                    ? "Add an assignment to begin building this course's assessment activities."
                    : "Your educator has not published any assignments here yet."}
                </p>
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          <div className="ca-detailHeader">
            <button
              className="textButton"
              onClick={() => {
                setSelected(null);
                setError("");
                loadData();
              }}
            >
              ← Back to course assignments
            </button>

            <div className="ca-detailHeaderActions">
              <span className={`ca-status ${selected.status}`}>
                {selected.status}
              </span>

              {isEducator && (
                <button
                  className="ca-deleteButton"
                  disabled={saving}
                  onClick={() => deleteAssignment(selected)}
                >
                  Delete question
                </button>
              )}
            </div>
          </div>

          <section className="panel ca-intro">
            <div>
              <p className="date">
                {course.code} · {course.group}
              </p>
              <h2>{selected.title}</h2>
              <p className="muted">
                {selected.instructions || "Complete the assignment."}
              </p>
            </div>

            <div className="ca-introMeta">
              <b>{selected.points} marks</b>
              <small>{toLocalDate(selected.due_at)}</small>
            </div>
          </section>

          {isProgramming ? (
            <>
              {isEducator ? (
                <>
                  <section className="panel ca-referencePanel">
                    <div className="panelHeader">
                      <div>
                        <h3>Educator reference solution</h3>
                        <p className="muted">
                          Expected outputs and expected exceptions are
                          generated by executing this trusted solution
                          using the Java grading worker.
                        </p>
                      </div>

                      <span
                        className={`ca-status ${
                          detail.job?.status || "draft"
                        }`}
                      >
                        {detail.job?.status || "not queued"}
                      </span>
                    </div>

                    {detail.job?.status === "ready" ? (
                      <p className="ca-success">
                        Reference execution completed. Expected outputs
                        and exceptions are saved privately for grading.
                      </p>
                    ) : detail.job?.status === "failed" ? (
                      <p className="ca-error">
                        {detail.job.error_message ||
                          "Reference execution failed."}
                      </p>
                    ) : (
                      <p className="muted">
                        {detail.job?.status === "running"
                          ? "The worker is executing each generated input case."
                          : detail.job?.status === "queued"
                            ? "Waiting for the Java grading worker."
                            : "No reference execution job is recorded."}
                      </p>
                    )}

                    <div className="ca-referenceSource">
                      <div
                        className="ca-sourceMode"
                        role="group"
                        aria-label="Reference solution input method"
                      >
                        <button
                          type="button"
                          className={
                            referenceInputMode === "editor"
                              ? "selected"
                              : ""
                          }
                          onClick={() =>
                            setReferenceInputMode("editor")
                          }
                        >
                          Write in editor
                        </button>

                        <button
                          type="button"
                          className={
                            referenceInputMode === "upload"
                              ? "selected"
                              : ""
                          }
                          onClick={() =>
                            setReferenceInputMode("upload")
                          }
                        >
                          Upload .java file
                        </button>
                      </div>

                      {referenceInputMode === "upload" && (
                        <label className="secondary ca-upload ca-referenceUpload">
                          Choose reference Java file
                          <input
                            type="file"
                            accept=".java,text/x-java-source"
                            onChange={handleReferenceFile}
                          />
                        </label>
                      )}

                      {referenceInputMode === "editor" ? (
                        <label className="ca-referenceEditorLabel">
                          Reference Java solution
                          <textarea
                            className="ca-codeEditor"
                            value={referenceCode}
                            onChange={(event) =>
                              setReferenceCode(event.target.value)
                            }
                            spellCheck="false"
                          />
                        </label>
                      ) : (
                        <div className="ca-uploadedSource">
                          <b>
                            {referenceFilename ||
                              "No Java file selected"}
                          </b>

                          <small>
                            {referenceCode
                              ? `${new Blob([
                                  referenceCode,
                                ]).size.toLocaleString()} bytes loaded. This file will be compiled and executed by the Java grading worker.`
                              : "Choose a .java file to load the reference solution."}
                          </small>

                          {referenceCode && (
                            <details>
                              <summary>
                                Preview uploaded source
                              </summary>
                              <pre>{referenceCode}</pre>
                            </details>
                          )}
                        </div>
                      )}

                      <label className="ca-fileNameField">
                        Java filename
                        <input
                          value={referenceFilename}
                          onChange={(event) =>
                            setReferenceFilename(event.target.value)
                          }
                          aria-label="Reference Java filename"
                        />
                      </label>
                    </div>

                    <button
                      className="secondary"
                      disabled={
                        saving ||
                        selected.status !== "draft" ||
                        detail.job?.status === "queued" ||
                        detail.job?.status === "running" ||
                        !referenceCode.trim()
                      }
                      onClick={rerunReferenceSolution}
                    >
                      {saving
                        ? "Queueing…"
                        : "Save reference code & re-run expected outputs"}
                    </button>

                    <div className="ca-caseTable">
                      <div className="ca-tableHead">
                        <span>Case</span>
                        <span>Type</span>
                        <span>Input</span>
                        <span>
                          Expected output / execution status
                        </span>
                        <span>Weight</span>
                      </div>

                      {detail.cases.map((testCase) => {
                        const hasExpected =
                          Object.prototype.hasOwnProperty.call(
                            detail.expected,
                            testCase.id
                          );

                        const expectedException =
                          detail.exceptions?.[testCase.id];

                        const caseStatus =
                          testCase.reference_status ||
                          (hasExpected || expectedException
                            ? "ready"
                            : "pending");

                        const outputLabel = expectedException
                          ? `Expected exception: ${expectedException.exceptionClass}${
                              expectedException.exceptionMessage
                                ? ` — ${expectedException.exceptionMessage}`
                                : ""
                            }`
                          : hasExpected
                            ? detail.expected[testCase.id] === ""
                              ? "(empty output)"
                              : detail.expected[testCase.id]
                            : caseStatus === "failed"
                              ? `Failed: ${
                                  testCase.reference_error ||
                                  "Reference execution failed."
                                }`
                              : caseStatus === "running"
                                ? "Running reference solution…"
                                : detail.job?.status === "failed"
                                  ? "Not generated — see job error"
                                  : caseStatus === "ready"
                                    ? "Output record missing — re-run reference solution"
                                    : detail.job?.status === "queued"
                                      ? "Waiting in queue…"
                                      : "Pending";

                        return (
                          <div
                            className="ca-tableRow"
                            key={testCase.id}
                          >
                            <b>{testCase.position}</b>
                            <span>{testCase.category}</span>
                            <code>
                              {testCase.input_text || "(empty)"}
                            </code>

                            <span
                              className={`ca-expectedOutput ca-expected-${caseStatus}`}
                            >
                              <small>{caseStatus.toUpperCase()}</small>
                              <span>{outputLabel}</span>
                            </span>

                            <span>{testCase.points}</span>
                          </div>
                        );
                      })}
                    </div>

                    <button
                      className="secondary"
                      onClick={() => loadDetail(selected)}
                    >
                      ↻ Refresh reference status
                    </button>
                  </section>

                  <section className="panel">
                    <div className="panelHeader">
                      <h3>Auto-JAT schema</h3>
                      <span className="muted">
                        {detail.settings?.functional_tdg || "None"} ·{" "}
                        {detail.settings?.structural_tdg || "None"}
                      </span>
                    </div>

                    <pre className="ca-schemaPreview">
                      {JSON.stringify(
                        detail.settings?.schema_config || {},
                        null,
                        2
                      )}
                    </pre>
                  </section>

                  
                  <section className="panel ca-attemptsPanel">
                    <div className="panelHeader">
                      <h3>Student submissions & attempt history</h3>
                      <span className="muted">
                        {detail.submissions.length} submissions
                      </span>
                    </div>

                    {detail.mostMissedCases?.length > 0 && (
                      <div className="ca-analytics">
                        <h4>Most missed test cases</h4>
                        <p className="muted">
                          Based on each student's latest graded attempt.
                        </p>

                        {detail.mostMissedCases
                          .slice()
                          .sort((a, b) => Number(b.failure_rate) - Number(a.failure_rate))
                          .map((item) => (
                            <div className="ca-analyticsRow" key={item.test_case_id}>
                              <div>
                                <b>{item.test_case_title}</b>
                                <small>
                                  {item.failed_students} of {item.total_students} students failed
                                </small>
                              </div>
                              <strong>
                                {(Number(item.failure_rate) * 100).toFixed(1)}%
                              </strong>
                            </div>
                          ))}
                      </div>
                    )}

                    {detail.submissions.length ? (
                      detail.submissions.map((submission) => (
                        <details className="ca-submission ca-attemptCard" key={submission.id}>
                          <summary className="ca-attemptSummary">
                            <div>
                              <b>Student {submission.student_id.slice(0, 8)}…</b>
                              <small>
                                Attempt {submission.attempt_number} ·{" "}
                                {toLocalDate(submission.submitted_at)}
                              </small>
                            </div>

                            <span className={`ca-status ${submission.status}`}>
                              {submission.status}
                            </span>

                            <div className="ca-scoreBlock">
                              <b>
                                {submission.total_score == null
                                  ? "Pending"
                                  : `${submission.total_score}/${submission.max_score}`}
                              </b>
                              <small>
                                {submission.raw_score != null
                                  ? `Raw ${submission.raw_score} · ${Math.round(
                                      Number(submission.score_multiplier ?? 1) * 100
                                    )}%`
                                  : ""}
                              </small>
                            </div>
                            <span className="ca-expandHint">View attempt ↓</span>
                          </summary>

                          <div className="ca-attemptDetails">
                            <div className="ca-attemptMeta">
                              <span>
                                <b>Attempt:</b> {submission.attempt_number}
                              </span>
                              <span>
                                <b>Multiplier:</b>{" "}
                                {Math.round(Number(submission.score_multiplier ?? 1) * 100)}%
                              </span>
                              <span>
                                <b>Raw score:</b> {submission.raw_score ?? "Pending"}
                              </span>
                              <span>
                                <b>Final score:</b> {submission.total_score ?? "Pending"}
                              </span>
                            </div>

                            <p>{submission.summary_feedback}</p>

                            <details className="ca-codeDetails">
                              <summary>View submitted source code</summary>
                              <pre>{submission.source_code || "Source code unavailable."}</pre>
                            </details>

                            <h4>Individual test case results</h4>

                            
                              <div className="ca-detailedResults">
                                {(submission.coding_test_results || [])
                                  .filter((result) => !result.is_hidden)
                                  .map((result) => {
                                    const ai = aiFeedbackState[result.id];

                                    const renderFeedbackItems = (value) => {
                                      const items = Array.isArray(value)
                                        ? value
                                        : value
                                          ? [value]
                                          : [];

                                      return items.length ? (
                                        <ul>
                                          {items.map((item, index) => (
                                            <li key={index}>{item}</li>
                                          ))}
                                        </ul>
                                      ) : (
                                        <p className="muted">No additional information available.</p>
                                      );
                                    };

                                    return (
                                      <div
                                        className={`ca-testResult ${
                                          result.passed ? "is-passed" : "is-failed"
                                        }`}
                                        key={result.id}
                                      >
                                        <div className="ca-testResultHeader">
                                          <span className="ca-resultIcon">
                                            {result.passed ? "✓" : "✕"}
                                          </span>

                                          <div>
                                            <b>{result.test_case_title}</b>
                                            <small>
                                              {result.passed ? "Correct" : "Incorrect"}
                                            </small>
                                          </div>

                                          <strong>
                                            {result.earned_points}/{result.max_points}
                                          </strong>
                                        </div>

                                        <div className="ca-outputGrid">
                                          <div>
                                            <label>Expected output</label>
                                            <pre>{result.expected_output || "Not available"}</pre>
                                          </div>

                                          <div>
                                            <label>Your output</label>
                                            <pre>{result.actual_output || "(empty)"}</pre>
                                          </div>
                                        </div>

                                        <p className="ca-autoFeedback">
                                          {result.feedback}
                                        </p>

                                        {!result.passed && (
                                          <div className="ca-aiFeedback">
                                            {(() => {
                                              const ai = aiFeedbackState[result.id];

                                              return (
                                                <>
                                                  <button
                                                    type="button"
                                                    className="ca-aiFeedbackButton"
                                                    disabled={ai?.loading}
                                                    onClick={() => requestAiFeedback(result.id)}
                                                  >
                                                    {ai?.loading
                                                      ? "Generating explanation..."
                                                      : ai?.feedback && ai.open
                                                        ? "Hide detailed explanation ↑"
                                                        : ai?.feedback
                                                          ? "See More ↓"
                                                          : "✦ See More ↓"}
                                                  </button>

                                                  {ai?.error && (
                                                    <p className="ca-aiFeedbackError">
                                                      {ai.error}
                                                    </p>
                                                  )}

                                                  {ai?.feedback && ai.open && (
                                                    <div className="ca-aiFeedbackContent">
                                                      <div className="ca-aiFeedbackHeading">
                                                        <div>
                                                          <b>Detailed AI explanation</b>
                                                          <p>
                                                            Additional guidance to help you understand
                                                            this failed test case.
                                                          </p>
                                                        </div>

                                                        <span>
                                                          Level {ai.feedbackLevel || result.feedback_level || 1}
                                                        </span>
                                                      </div>

                                                      <div className="ca-aiFeedbackSection">
                                                        <h4>Why this happened</h4>
                                                        <p>{ai.feedback.why_failed}</p>
                                                      </div>

                                                      <div className="ca-aiFeedbackSection">
                                                        <h4>What we noticed in your code</h4>
                                                        <p>{ai.feedback.code_observation}</p>
                                                      </div>

                                                      <div className="ca-aiFeedbackSection">
                                                        <h4>What to check</h4>
                                                        <p>{ai.feedback.what_to_check}</p>
                                                      </div>

                                                      <div className="ca-aiFeedbackSection">
                                                        <h4>What you should do next</h4>
                                                        <p>{ai.feedback.what_to_do_next}</p>
                                                      </div>

                                                      {ai.feedback.hints?.length > 0 && (
                                                        <div className="ca-aiFeedbackSection ca-aiHints">
                                                          <h4>Helpful hints</h4>
                                                          <ul>
                                                            {ai.feedback.hints.map((hint, index) => (
                                                              <li key={index}>{hint}</li>
                                                            ))}
                                                          </ul>
                                                        </div>
                                                      )}

                                                      <p className="ca-aiDisclaimer">
                                                        This explanation provides guidance, not a corrected
                                                        solution. Review your own code and try again.
                                                      </p>
                                                    </div>
                                                  )}
                                                </>
                                              );
                                            })()}
                                          </div>
                                        )}

                                        {detail.lecturerFeedback?.[result.id]?.feedback && (
                                          <div className="ca-studentFeedback">
                                            <b>Lecturer feedback</b>
                                            <p>
                                              {detail.lecturerFeedback[result.id].feedback}
                                            </p>
                                          </div>
                                        )}

                                        {!result.passed && (
                                          <div className="ca-aiFeedback">
                                            <button
                                              type="button"
                                              className="ca-aiFeedbackButton"
                                              disabled={ai?.loading}
                                              onClick={() => requestAiFeedback(result.id)}
                                            >
                                              {ai?.loading
                                                ? "Generating explanation..."
                                                : ai?.feedback && ai.open
                                                  ? "Hide detailed explanation ↑"
                                                  : ai?.feedback
                                                    ? "See More ↓"
                                                    : "✦ See More ↓"}
                                            </button>

                                            {ai?.error && (
                                              <p className="ca-aiFeedbackError">
                                                {ai.error}
                                              </p>
                                            )}

                                            {ai?.feedback && ai.open && (
                                              <div className="ca-aiFeedbackContent">
                                                <div className="ca-aiFeedbackHeading">
                                                  <div>
                                                    <b>Understanding your mistake</b>
                                                    <p>
                                                      Your personalised explanation
                                                    </p>
                                                  </div>

                                                  <span>
                                                    Level {ai.feedbackLevel || "—"}
                                                  </span>
                                                </div>

                                                <div className="ca-aiFeedbackSection">
                                                  <h4>1. Why this test case failed</h4>
                                                  <p>{ai.feedback.why_failed}</p>
                                                </div>

                                                {ai.feedback.code_observation && (
                                                  <div className="ca-aiFeedbackSection">
                                                    <h4>2. What we noticed in your code</h4>
                                                    <p>{ai.feedback.code_observation}</p>
                                                  </div>
                                                )}

                                                <div className="ca-aiFeedbackSection">
                                                  <h4>3. What you should check</h4>
                                                  {renderFeedbackItems(
                                                    ai.feedback.what_to_check
                                                  )}
                                                </div>

                                                <div className="ca-aiFeedbackSection">
                                                  <h4>4. What you should do next</h4>
                                                  {renderFeedbackItems(
                                                    ai.feedback.what_to_do_next
                                                  )}
                                                </div>

                                                <div className="ca-aiFeedbackSection ca-aiHints">
                                                  <h4>Hints to help you improve</h4>
                                                  {renderFeedbackItems(
                                                    ai.feedback.hints
                                                  )}
                                                </div>

                                                <p className="ca-aiDisclaimer">
                                                  These explanations are learning hints, not a
                                                  replacement solution. Try applying the ideas
                                                  to your own code.
                                                </p>
                                              </div>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                              </div>

                          </div>
                        </details>
                      ))
                    ) : (
                      <p className="muted">No students have submitted code yet.</p>
                    )}
                  </section>


                  {selected.status === "draft" && (
                    <button
                      className="primary"
                      disabled={
                        saving || detail.job?.status !== "ready"
                      }
                      onClick={() => publish(selected)}
                    >
                      Publish assignment to students
                    </button>
                  )}
                </>
              ) : (
                <>
                  <section className="panel ca-studentCode">
                    <div className="panelHeader">
                      <div>
                        <h3>Submit your Java solution</h3>
                        <p className="muted">
                          Paste your Java source or upload a .java file.
                        </p>
                      </div>

                      <label className="secondary ca-upload">
                        Upload .java
                        <input
                          type="file"
                          accept=".java,text/x-java-source"
                          onChange={(event) => {
                            const file = event.target.files?.[0];

                            if (!file) return;

                            setStudentFilename(file.name);

                            const reader = new FileReader();

                            reader.onload = () =>
                              setStudentCode(
                                String(reader.result || "")
                              );

                            reader.readAsText(file);
                          }}
                        />
                      </label>
                    </div>

                    <textarea
                      className="ca-codeEditor"
                      spellCheck="false"
                      value={studentCode}
                      onChange={(event) =>
                        setStudentCode(event.target.value)
                      }
                      placeholder={
                        "public class Main {\n    public static void main(String[] args) {\n        // Your solution\n    }\n}"
                      }
                    />

                    <div className="ca-editorFooter">
                      <span>{studentFilename} · Java</span>

                      <button
                        className="primary"
                        disabled={saving || !studentCode.trim()}
                        onClick={submitStudentCode}
                      >
                        {saving
                          ? "Submitting…"
                          : "Submit for grading"}
                      </button>
                    </div>

                    <p className="muted">
                      Submitted code is processed by the Java grading
                      worker, not in your browser.
                    </p>
                  </section>

                  
                <section className="panel ca-attemptsPanel">
                  <h3>Your submission history</h3>

                  {detail.submissions.length ? (
                    detail.submissions.map((submission) => (
                      <details className="ca-submission ca-attemptCard" key={submission.id}>
                        <summary className="ca-attemptSummary">
                          <div>
                            <b>Attempt {submission.attempt_number}</b>
                            <small>{toLocalDate(submission.submitted_at)}</small>
                          </div>

                          <span className={`ca-status ${submission.status}`}>
                            {submission.status}
                          </span>

                          <div className="ca-scoreBlock">
                            <b>
                              {submission.total_score == null
                                ? "Pending"
                                : `${submission.total_score}/${submission.max_score}`}
                            </b>
                            <small>
                              {submission.raw_score != null
                                ? `Raw ${submission.raw_score} · ${Math.round(
                                    Number(submission.score_multiplier ?? 1) * 100
                                  )}%`
                                : ""}
                            </small>
                          </div>
                          <span className="ca-expandHint">View results ↓</span>
                        </summary>

                        <div className="ca-attemptDetails">
                          <div className="ca-attemptMeta">
                            <span>
                              <b>Attempt:</b> {submission.attempt_number}
                            </span>
                            <span>
                              <b>Score before penalty:</b> {submission.raw_score ?? "Pending"}
                            </span>
                            <span>
                              <b>Attempt multiplier:</b>{" "}
                              {Math.round(Number(submission.score_multiplier ?? 1) * 100)}%
                            </span>
                            <span>
                              <b>Final score:</b> {submission.total_score ?? "Pending"}
                            </span>
                          </div>

                          <p>{submission.summary_feedback}</p>

                          <div className="ca-detailedResults">
                            {(submission.coding_test_results || [])
                              .filter((result) => !result.is_hidden)
                              .map((result) => (
                                <div
                                  className={`ca-testResult ${
                                    result.passed ? "is-passed" : "is-failed"
                                  }`}
                                  key={result.id}
                                >
                                  <div className="ca-testResultHeader">
                                    <span className="ca-resultIcon">
                                      {result.passed ? "✓" : "✕"}
                                    </span>
                                    <div>
                                      <b>{result.test_case_title}</b>
                                      <small>
                                        {result.passed ? "Correct" : "Incorrect"}
                                      </small>
                                    </div>
                                    <strong>
                                      {result.earned_points}/{result.max_points}
                                    </strong>
                                  </div>

                                  <div className="ca-outputGrid">
                                    <div>
                                      <label>Expected output</label>
                                      <pre>{result.expected_output || "Not available"}</pre>
                                    </div>
                                    <div>
                                      <label>Your output</label>
                                      <pre>{result.actual_output || "(empty)"}</pre>
                                    </div>
                                  </div>

                                  <p className="ca-autoFeedback">
                                    {result.feedback}
                                  </p>

                                  {!result.passed && (
                                    <div className="ca-aiFeedback">
                                      {(() => {
                                        const ai = aiFeedbackState[result.id];

                                        return (
                                          <>
                                            <button
                                              type="button"
                                              className="ca-aiFeedbackButton"
                                              disabled={ai?.loading}
                                              onClick={() => requestAiFeedback(result.id)}
                                            >
                                              {ai?.loading
                                                ? "Generating explanation..."
                                                : ai?.feedback && ai.open
                                                  ? "Hide detailed explanation ↑"
                                                  : ai?.feedback
                                                    ? "See More ↓"
                                                    : "✦ See More ↓"}
                                            </button>

                                            {ai?.error && (
                                              <p className="ca-aiFeedbackError">
                                                {ai.error}
                                              </p>
                                            )}

                                            {ai?.feedback && ai.open && (
                                              <div className="ca-aiFeedbackContent">
                                                <div className="ca-aiFeedbackHeading">
                                                  <div>
                                                    <b>Detailed AI explanation</b>
                                                    <p>
                                                      Additional guidance to help you understand
                                                      this failed test case.
                                                    </p>
                                                  </div>

                                                  <span>
                                                    Level {ai.feedbackLevel || result.feedback_level || 1}
                                                  </span>
                                                </div>

                                                <div className="ca-aiFeedbackSection">
                                                  <h4>Why this happened</h4>
                                                  <p>{ai.feedback.why_failed}</p>
                                                </div>

                                                <div className="ca-aiFeedbackSection">
                                                  <h4>What we noticed in your code</h4>
                                                  <p>{ai.feedback.code_observation}</p>
                                                </div>

                                                <div className="ca-aiFeedbackSection">
                                                  <h4>What to check</h4>
                                                  <p>{ai.feedback.what_to_check}</p>
                                                </div>

                                                <div className="ca-aiFeedbackSection">
                                                  <h4>What you should do next</h4>
                                                  <p>{ai.feedback.what_to_do_next}</p>
                                                </div>

                                                {ai.feedback.hints?.length > 0 && (
                                                  <div className="ca-aiFeedbackSection ca-aiHints">
                                                    <h4>Helpful hints</h4>
                                                    <ul>
                                                      {ai.feedback.hints.map((hint, index) => (
                                                        <li key={index}>{hint}</li>
                                                      ))}
                                                    </ul>
                                                  </div>
                                                )}

                                                <p className="ca-aiDisclaimer">
                                                  This explanation provides guidance, not a corrected
                                                  solution. Review your own code and try again.
                                                </p>
                                              </div>
                                            )}
                                          </>
                                        );
                                      })()}
                                    </div>
                                  )}

                                  {detail.lecturerFeedback?.[result.id]?.feedback && (
                                    <div className="ca-studentFeedback">
                                      <b>Lecturer feedback</b>
                                      <p>
                                        {detail.lecturerFeedback[result.id].feedback}
                                      </p>
                                    </div>
                                  )}
                                </div>
                              ))}
                          </div>
                        </div>
                      </details>
                    ))
                  ) : (
                    <p className="muted">No submissions yet.</p>
                  )}
                </section>

                </>
              )}
            </>
          ) : (
            <section className="panel ca-questionPanel">
              <h3>
                {detail.questions[0]?.question_text || "Question"}
              </h3>

              <p className="muted">
                {detail.questions[0]?.points ?? selected.points} marks ·{" "}
                {selected.assignment_type}
              </p>

              {isEducator ? (
                <>
                  <h4>Student responses</h4>

                  {detail.answerKey?.correct && (
                    <p className="ca-note">
                      Correct answer:{" "}
                      <b>{detail.answerKey.correct}</b>
                    </p>
                  )}

                  {detail.attempts.length ? (
                    detail.attempts.map((attempt) => {
                      const form = gradeForms[attempt.id] || {
                        score: attempt.score ?? "",
                        feedback: attempt.feedback || "",
                      };

                      return (
                        <div
                          className="ca-genericAttempt"
                          key={attempt.id}
                        >
                          <div>
                            <b>
                              Student{" "}
                              {attempt.student_id.slice(0, 8)}…
                            </b>
                            <small>
                              {toLocalDate(attempt.submitted_at)}
                            </small>
                          </div>

                          <pre>
                            {JSON.stringify(
                              attempt.answers,
                              null,
                              2
                            )}
                          </pre>

                          <div className="ca-gradeRow">
                            <label>
                              Mark (max {selected.points})
                              <input
                                type="number"
                                min="0"
                                max={selected.points}
                                step="0.5"
                                value={form.score}
                                onChange={(event) =>
                                  setGradeForms((prev) => ({
                                    ...prev,
                                    [attempt.id]: {
                                      ...form,
                                      score: event.target.value,
                                    },
                                  }))
                                }
                              />
                            </label>

                            <label>
                              Feedback
                              <textarea
                                rows="2"
                                value={form.feedback}
                                onChange={(event) =>
                                  setGradeForms((prev) => ({
                                    ...prev,
                                    [attempt.id]: {
                                      ...form,
                                      feedback: event.target.value,
                                    },
                                  }))
                                }
                              />
                            </label>

                            <button
                              className="primary"
                              disabled={saving}
                              onClick={() =>
                                gradeGenericAttempt(attempt)
                              }
                            >
                              {saving
                                ? "Saving…"
                                : attempt.score == null
                                  ? "Save grade"
                                  : "Update grade"}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <p className="muted">No responses yet.</p>
                  )}
                </>
              ) : (
                <>
                  {detail.attempts[0] && (
                    <div className="ca-note">
                      Response submitted.{" "}
                      {detail.attempts[0].score == null
                        ? "Waiting for educator grading."
                        : `Mark: ${detail.attempts[0].score}/${selected.points}`}{" "}
                      {detail.attempts[0].feedback || ""}
                    </div>
                  )}

                  {detail.questions[0]?.question_type ===
                  "multiple_choice" ? (
                    <div className="ca-options">
                      {(detail.questions[0]?.options || []).map(
                        (option, index) => (
                          <label key={index}>
                            <input
                              type="radio"
                              name="mcq"
                              value={option}
                              checked={genericAnswer === option}
                              onChange={() =>
                                setGenericAnswer(option)
                              }
                            />
                            {option}
                          </label>
                        )
                      )}
                    </div>
                  ) : (
                    <textarea
                      rows="8"
                      value={genericAnswer}
                      onChange={(event) =>
                        setGenericAnswer(event.target.value)
                      }
                      placeholder={
                        detail.questions[0]?.question_type === "essay"
                          ? "Write your essay response…"
                          : "Write your answer…"
                      }
                    />
                  )}

                  <button
                    className="primary"
                    disabled={
                      saving ||
                      !genericAnswer.trim() ||
                      detail.attempts.length > 0
                    }
                    onClick={submitGenericAnswer}
                  >
                    {detail.attempts.length
                      ? "Response submitted"
                      : saving
                        ? "Submitting…"
                        : "Submit answer"}
                  </button>
                </>
              )}
            </section>
          )}
        </>
      )}

      {showWizard && (
        <div className="ca-modalBackdrop">
          <div className="ca-wizard" role="dialog" aria-modal="true">
            <div className="ca-wizardHeader">
              <div>
                <p className="date">
                  {course.code} · {course.group}
                </p>
                <h2>Add Assignment</h2>
                <small>
                  Step{" "}
                  {wizardStep === "type"
                    ? "1"
                    : wizardStep === "details"
                      ? "2"
                      : wizardStep === "tdg"
                        ? "3"
                        : "4"}{" "}
                  of {assignmentType === "programming" ? "4" : "2"}
                </small>
              </div>

              <button
                className="iconButton"
                onClick={() => setShowWizard(false)}
              >
                ×
              </button>
            </div>

            {wizardStep === "type" && (
              <div className="ca-wizardBody">
                <h3>
                  What type of question would you like to add?
                </h3>

                <div className="ca-typeGrid">
                  {TYPES.map((type) => (
                    <button
                      type="button"
                      className={`ca-typeChoice ${
                        assignmentType === type.id ? "selected" : ""
                      }`}
                      key={type.id}
                      onClick={() => setAssignmentType(type.id)}
                    >
                      <b>{type.icon}</b>
                      <strong>{type.label}</strong>
                      <small>{type.description}</small>
                    </button>
                  ))}
                </div>

                <div className="ca-wizardActions">
                  <button
                    className="secondary"
                    onClick={() => setShowWizard(false)}
                  >
                    Cancel
                  </button>

                  <button
                    className="primary"
                    onClick={startQuestionWizard}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}

            {wizardStep === "details" && (
              <form
                className="ca-wizardBody"
                onSubmit={(event) => {
                  event.preventDefault();

                  if (assignmentType === "programming") {
                    setWizardStep("tdg");
                  } else {
                    saveGenericQuestion(event);
                  }
                }}
              >
                <h3>{selectedType?.label} question details</h3>

                <label>
                  Title
                  <input
                    required
                    value={title}
                    onChange={(event) =>
                      setTitle(event.target.value)
                    }
                    placeholder="Assignment question title"
                  />
                </label>

                <label>
                  Description / instructions
                  <textarea
                    rows="4"
                    value={description}
                    onChange={(event) =>
                      setDescription(event.target.value)
                    }
                    placeholder="Instructions visible to students"
                  />
                </label>

                <label>
                  Due date and time
                  <input
                    type="datetime-local"
                    value={dueAt}
                    onChange={(event) =>
                      setDueAt(event.target.value)
                    }
                  />
                </label>

                <label>
                  Folder
                  <select
                    value={folderId}
                    onChange={(event) =>
                      setFolderId(event.target.value)
                    }
                  >
                    <option value="">Unfiled</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Total marks
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={points}
                    onChange={(event) =>
                      setPoints(event.target.value)
                    }
                  />
                </label>

                {assignmentType !== "programming" && (
                  <>
                    <label>
                      Question
                      <textarea
                        rows="5"
                        required
                        value={questionText}
                        onChange={(event) =>
                          setQuestionText(event.target.value)
                        }
                        placeholder="Enter the question shown to students"
                      />
                    </label>

                    {assignmentType === "multiple_choice" && (
                      <div className="ca-optionsEditor">
                        <h4>Answer options</h4>

                        {options.map((option, index) => (
                          <div key={index}>
                            <label>
                              Option {index + 1}
                              <input
                                value={option}
                                onChange={(event) =>
                                  setOptions((prev) =>
                                    prev.map((value, i) =>
                                      i === index
                                        ? event.target.value
                                        : value
                                    )
                                  )
                                }
                              />
                            </label>

                            <label className="ca-correct">
                              <input
                                type="radio"
                                name="correct"
                                checked={
                                  correctOption === String(index)
                                }
                                onChange={() =>
                                  setCorrectOption(String(index))
                                }
                              />
                              Correct
                            </label>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}

                <div className="ca-wizardActions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setWizardStep("type")}
                  >
                    Back
                  </button>

                  <button
                    className="primary"
                    disabled={saving}
                  >
                    {saving
                      ? "Saving…"
                      : assignmentType === "programming"
                        ? "Next: Auto-JAT setup"
                        : "Save question as draft"}
                  </button>
                </div>
              </form>
            )}

            {wizardStep === "tdg" && (
              <div className="ca-wizardBody ca-tdgBody">
                <h3>Test Data Generation (TDG) Module</h3>

                <p className="muted">
                  Choose the Auto-JAT functional and structural
                  strategies for this programming question.
                </p>

                <div className="ca-tdgPicker">
                  <label>
                    Functional Testing (TDG)
                    <select
                      value={functionalTDG}
                      onChange={(event) => {
                        setFunctionalTDG(event.target.value);
                        setTdgSet(false);
                        setVariablesReady(false);
                        setGeneratedCases([]);
                      }}
                    >
                      {FUNCTIONAL_TDG_OPTIONS.map((option) => (
                        <option key={option}>{option}</option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Structural Testing (TDG)
                    <select
                      value={structuralTDG}
                      onChange={(event) => {
                        setStructuralTDG(event.target.value);
                        setTdgSet(false);
                        setStructuralReady(false);
                        setGeneratedCases([]);
                      }}
                    >
                      {STRUCTURAL_TDG_OPTIONS.map((option) => (
                        <option key={option}>{option}</option>
                      ))}
                    </select>
                  </label>

                  <button
                    className="primary"
                    onClick={setTDG}
                  >
                    Set
                  </button>
                </div>

                {tdgSet && (
                  <div className="ca-configSelections">
                    <section className="ca-configCard">
                      <div>
                        <h4>
                          {functionalTDG === "None"
                            ? "Input and output schema"
                            : `Functional testing: ${functionalTDG}`}
                        </h4>

                        <p className="muted">
                          Configure the input/output schema and maximum
                          number of attempts for this question.
                        </p>
                      </div>

                      <button
                        className="secondary"
                        onClick={configureFunctional}
                      >
                        {variablesReady
                          ? "Re-configure"
                          : "Configure"}
                      </button>

                      {activeConfigure === "functional" && (
                        <div className="ca-configExpanded">
                          <div className="ca-countGrid">
                            <label>
                              Number of input variables
                              <input
                                type="number"
                                min="1"
                                max="5"
                                value={inputCount}
                                onChange={(event) => {
                                  const value = Math.max(
                                    1,
                                    Math.min(
                                      5,
                                      Number(event.target.value) || 1
                                    )
                                  );

                                  setInputCount(value);

                                  setVariables((old) =>
                                    Array.from(
                                      { length: value },
                                      (_, i) =>
                                        old[i] || emptyVariable(i)
                                    )
                                  );

                                  setVariablesReady(false);
                                  setGeneratedCases([]);
                                }}
                              />
                            </label>

                            <label>
                              Number of output variables
                              <input
                                type="number"
                                min="1"
                                max="5"
                                value={outputCount}
                                onChange={(event) => {
                                  setOutputCount(
                                    Math.max(
                                      1,
                                      Math.min(
                                        5,
                                        Number(event.target.value) || 1
                                      )
                                    )
                                  );

                                  setVariablesReady(false);
                                  setGeneratedCases([]);
                                }}
                              />
                            </label>

                            <label>
                              Number of attempts allowed
                              <input
                                type="number"
                                min="1"
                                max="20"
                                value={maxAttempts}
                                onChange={(event) =>
                                  setMaxAttempts(
                                    Math.max(
                                      1,
                                      Math.min(
                                        20,
                                        Number(event.target.value) || 1
                                      )
                                    )
                                  )
                                }
                              />
                            </label>
                          </div>

                          <div className="ca-schemaRows">
                            <h4>Input variable schema</h4>

                            {variables.map((row, index) => (
                              <div
                                className="ca-variableCard"
                                key={row.id}
                              >
                                <div className="ca-variableTitle">
                                  <b>Input {index + 1}</b>
                                  <span>
                                    {row.name || "Not configured"}
                                  </span>
                                </div>

                                <div className="ca-countGrid">
                                  <label>
                                    Input variable name
                                    <input
                                      value={row.name}
                                      onChange={(event) =>
                                        changeVariable(index, {
                                          name: event.target.value,
                                        })
                                      }
                                    />
                                  </label>

                                  <label>
                                    Data type
                                    <select
                                      value={row.typeOfVariable}
                                      onChange={(event) =>
                                        changeVariable(index, {
                                          typeOfVariable:
                                            event.target.value,
                                          type: "",
                                          category: "",
                                          s1: "",
                                          r1: "",
                                          r2: "",
                                          weights: {},
                                        })
                                      }
                                    >
                                      <option value="">
                                        Select type
                                      </option>
                                      <option>Numeric</option>
                                      <option>Character</option>
                                      <option>String</option>
                                      <option>Boolean</option>
                                    </select>
                                  </label>

                                  {row.typeOfVariable === "Numeric" && (
                                    <label>
                                      Numeric type
                                      <select
                                        value={row.type}
                                        onChange={(event) =>
                                          changeVariable(index, {
                                            type: event.target.value,
                                            weights: {},
                                          })
                                        }
                                      >
                                        <option value="">
                                          Select numeric type
                                        </option>
                                        <option value="integer">
                                          Integer
                                        </option>
                                        <option value="real_number">
                                          Real-Number
                                        </option>
                                        <option value="byte">
                                          Byte
                                        </option>
                                      </select>
                                    </label>
                                  )}

                                  <label>
                                    Category of data type value
                                    <select
                                      value={row.category}
                                      onChange={(event) =>
                                        changeVariable(index, {
                                          category: event.target.value,
                                          weights: {},
                                        })
                                      }
                                    >
                                      <option value="">
                                        Select category
                                      </option>

                                      {(
                                        row.typeOfVariable === "Numeric"
                                          ? [
                                              "Global",
                                              "Positive",
                                              "Negative",
                                              "Range",
                                              "Specific",
                                            ]
                                          : [
                                              "Character",
                                              "String",
                                              "Boolean",
                                            ].includes(
                                              row.typeOfVariable
                                            )
                                            ? ["Global", "Specific"]
                                            : []
                                      ).map((value) => (
                                        <option key={value}>
                                          {value}
                                        </option>
                                      ))}
                                    </select>
                                  </label>

                                  {row.category === "Range" && (
                                    <>
                                      <label>
                                        Range start (r1)
                                        <input
                                          type="number"
                                          value={row.r1}
                                          onChange={(event) =>
                                            changeVariable(index, {
                                              r1: event.target.value,
                                            })
                                          }
                                        />
                                      </label>

                                      <label>
                                        Range end (r2)
                                        <input
                                          type="number"
                                          value={row.r2}
                                          onChange={(event) =>
                                            changeVariable(index, {
                                              r2: event.target.value,
                                            })
                                          }
                                        />
                                      </label>
                                    </>
                                  )}

                                  {row.category === "Specific" && (
                                    <label>
                                      Specific value (s1)
                                      {row.typeOfVariable ===
                                      "Boolean" ? (
                                        <select
                                          value={
                                            row.s1 === true
                                              ? "true"
                                              : row.s1 === false
                                                ? "false"
                                                : ""
                                          }
                                          onChange={(event) =>
                                            changeVariable(index, {
                                              s1:
                                                event.target.value ===
                                                "true",
                                            })
                                          }
                                        >
                                          <option value="">
                                            Select
                                          </option>
                                          <option value="true">
                                            true
                                          </option>
                                          <option value="false">
                                            false
                                          </option>
                                        </select>
                                      ) : (
                                        <input
                                          type={
                                            row.typeOfVariable ===
                                            "Numeric"
                                              ? "number"
                                              : "text"
                                          }
                                          value={row.s1}
                                          onChange={(event) =>
                                            changeVariable(index, {
                                              s1: event.target.value,
                                            })
                                          }
                                        />
                                      )}
                                    </label>
                                  )}

                                  <label>
                                    Relation to output variable
                                    <select
                                      value={row.relation}
                                      onChange={(event) =>
                                        changeVariable(index, {
                                          relation: event.target.value,
                                        })
                                      }
                                    >
                                      <option value="">
                                        Select relation
                                      </option>

                                      {Array.from(
                                        { length: outputCount },
                                        (_, i) => (
                                          <option key={i}>
                                            output {i + 1}
                                          </option>
                                        )
                                      )}
                                    </select>
                                  </label>

                                  {(
                                    functionalTDG ===
                                      "Array or iteration" ||
                                    functionalTDG ===
                                      "Array of Object or Vector"
                                  ) && (
                                    <>
                                      <label className="ca-inlineCheck">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(row.isArray)}
                                          onChange={(event) =>
                                            changeVariable(index, {
                                              isArray:
                                                event.target.checked,
                                            })
                                          }
                                        />
                                        This input is an array /
                                        collection
                                      </label>

                                      {row.isArray && (
                                        <label>
                                          Array size
                                          <input
                                            type="number"
                                            min="1"
                                            max="50"
                                            value={row.arraySize || 1}
                                            onChange={(event) =>
                                              changeVariable(index, {
                                                arraySize: Math.max(
                                                  1,
                                                  Math.min(
                                                    50,
                                                    Number(
                                                      event.target.value
                                                    ) || 1
                                                  )
                                                ),
                                              })
                                            }
                                          />
                                        </label>
                                      )}
                                    </>
                                  )}
                                </div>

                                {conditionSet(row).length > 0 && (
                                  <div className="ca-weightGrid">
                                    <b>Auto-JAT conditions and weights</b>

                                    {conditionSet(row).map(
                                      (condition) => (
                                        <label key={condition}>
                                          {condition}
                                          <input
                                            type="number"
                                            min="0"
                                            step="0.1"
                                            value={
                                              row.weights?.[condition] ??
                                              1
                                            }
                                            onChange={(event) =>
                                              changeVariable(index, {
                                                weights: {
                                                  ...(row.weights || {}),
                                                  [condition]:
                                                    event.target.value,
                                                },
                                              })
                                            }
                                          />
                                        </label>
                                      )
                                    )}
                                  </div>
                                )}

                                {validateVariable(row) && (
                                  <small className="ca-validation">
                                    {validateVariable(row)}
                                  </small>
                                )}
                              </div>
                            ))}
                          </div>

                          {isLoopStructure(functionalTDG) && (
                            <div className="ca-loopBox">
                              <h4>Loop variable as input</h4>

                              <label>
                                Loop input variable
                                <select
                                  value={loopConfig.inputName}
                                  onChange={(event) =>
                                    changeLoopConfig({
                                      inputName: event.target.value,
                                    })
                                  }
                                >
                                  <option value="">
                                    Select input variable
                                  </option>

                                  {variables.map((variable) => (
                                    <option
                                      key={variable.id}
                                      value={variable.name}
                                    >
                                      {variable.name}
                                    </option>
                                  ))}
                                </select>
                              </label>

                              <label>
                                Maximum loop iterations
                                <input
                                  type="number"
                                  min="1"
                                  max="50"
                                  value={loopConfig.maxIterations}
                                  onChange={(event) =>
                                    changeLoopConfig({
                                      maxIterations:
                                        event.target.value,
                                    })
                                  }
                                />
                              </label>

                              <label>
                                Sentinel sequence
                                <select
                                  value={loopConfig.sequence}
                                  onChange={(event) =>
                                    changeLoopConfig({
                                      sequence: event.target.value,
                                    })
                                  }
                                >
                                  <option value="NOT_INVOLVE_FIRST_IN_SEQUENCE">
                                    Not involve first in sequence
                                  </option>
                                  <option value="FIRST_IN_SEQUENCE">
                                    First in sequence
                                  </option>
                                  <option value="LAST_IN_SEQUENCE">
                                    Last in sequence
                                  </option>
                                  <option value="MIDDLE_IN_SEQUENCE">
                                    Middle in sequence
                                  </option>
                                </select>
                              </label>
                            </div>
                          )}

                          <div className="ca-wizardActions">
                            <button
                              className="primary"
                              onClick={saveFunctionalConfig}
                            >
                              Save schema configuration
                            </button>
                          </div>
                        </div>
                      )}
                    </section>

                    {/* Execution outcome configuration */}
                    {functionalTDG !== "None" &&
                      variablesReady && (
                        <section className="ca-configCard ca-executionConfig">
                          <div>
                            <h4>Execution outcome rules</h4>
                            <p className="muted">
                              Configure how the reference solution is
                              expected to behave for each generated
                              input condition. All conditions default
                              to normal completion.
                            </p>
                          </div>

                          {variables.map((row, index) => {
                            const conditions = conditionSet(row);

                            if (!conditions.length) return null;

                            return (
                              <div
                                className="ca-variableCard"
                                key={row.id}
                              >
                                <div className="ca-variableTitle">
                                  <b>
                                    Input {index + 1}: {row.name}
                                  </b>
                                  <span>{row.typeOfVariable}</span>
                                </div>

                                <div className="ca-executionRuleList">
                                  {conditions.map((condition) => {
                                    const key = executionRuleKey(
                                      row.name,
                                      condition
                                    );

                                    const rule =
                                      executionRules[key] ||
                                      defaultExecutionRule;

                                    return (
                                      <div
                                        className="ca-executionRule"
                                        key={condition}
                                      >
                                        <div>
                                          <b>{condition}</b>
                                          <small>
                                            Expected behaviour for this
                                            input condition
                                          </small>
                                        </div>

                                        <label>
                                          Execution outcome
                                          <select
                                            value={rule.mode}
                                            onChange={(event) =>
                                              changeExecutionRule(
                                                row.name,
                                                condition,
                                                {
                                                  mode: event.target
                                                    .value,
                                                  exceptionClass: "",
                                                }
                                              )
                                            }
                                          >
                                            <option value="normal">
                                              Normal completion expected
                                            </option>

                                            <option value="handle_invalid">
                                              Handle / reject invalid
                                              input normally
                                            </option>

                                            <option value="expected_exception">
                                              Expected Java exception
                                            </option>
                                          </select>
                                        </label>

                                        {rule.mode ===
                                          "expected_exception" && (
                                          <label>
                                            Expected exception class
                                            <select
                                              value={
                                                rule.exceptionClass
                                              }
                                              onChange={(event) =>
                                                changeExecutionRule(
                                                  row.name,
                                                  condition,
                                                  {
                                                    exceptionClass:
                                                      event.target.value,
                                                  }
                                                )
                                              }
                                            >
                                              <option value="">
                                                Select exception
                                              </option>

                                              {JAVA_EXCEPTIONS.map(
                                                ([value, label]) => (
                                                  <option
                                                    key={value}
                                                    value={value}
                                                  >
                                                    {label}
                                                  </option>
                                                )
                                              )}
                                            </select>
                                          </label>
                                        )}

                                        {rule.mode ===
                                          "handle_invalid" && (
                                          <small>
                                            The program must finish
                                            normally. Its output will be
                                            compared with the reference
                                            solution's validation output.
                                          </small>
                                        )}

                                        {rule.mode ===
                                          "expected_exception" && (
                                          <small>
                                            Only the selected exact Java
                                            exception class will be
                                            accepted. Other exceptions,
                                            compilation errors and
                                            timeouts will fail.
                                          </small>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}

                          <p className="muted">
                            These rules are attached to input
                            conditions, not individual generated test
                            cases. Every generated case inherits the
                            rules of its input conditions.
                          </p>
                        </section>
                      )}

                    {structuralTDG !== "None" && (
                      <section className="ca-configCard">
                        <div>
                          <h4>
                            Structural testing: {structuralTDG}
                          </h4>
                          <p className="muted">
                            Configure decision conditions and/or loop
                            scenarios.
                          </p>
                        </div>

                        <button
                          className="secondary"
                          onClick={() => {
                            const opening =
                              activeConfigure !== "structural";

                            setActiveConfigure(
                              opening ? "structural" : ""
                            );

                            if (opening) {
                              setStructuralReady(false);
                              setGeneratedCases([]);
                            }
                          }}
                        >
                          {structuralReady
                            ? "Re-configure"
                            : "Configure"}
                        </button>

                        {activeConfigure === "structural" && (
                          <div className="ca-configExpanded">
                            {isSelectionStructure(structuralTDG) && (
                              <div className="ca-decisionBox">
                                <h4>
                                  Decision and condition definition
                                  (MC/DC)
                                </h4>

                                {decisions.map(
                                  (decision, dIndex) => (
                                    <div
                                      className="ca-decisionCard"
                                      key={decision.id}
                                    >
                                      <div className="ca-decisionHead">
                                        <input
                                          value={decision.name}
                                          onChange={(event) =>
                                            setDecisions((prev) =>
                                              prev.map((item, i) =>
                                                i === dIndex
                                                  ? {
                                                      ...item,
                                                      name: event.target
                                                        .value,
                                                    }
                                                  : item
                                              )
                                            )
                                          }
                                        />

                                        <button
                                          className="textButton"
                                          disabled={
                                            decisions.length === 1
                                          }
                                          onClick={() =>
                                            setDecisions((prev) =>
                                              prev.filter(
                                                (_, i) =>
                                                  i !== dIndex
                                              )
                                            )
                                          }
                                        >
                                          Remove decision
                                        </button>
                                      </div>

                                      {decision.conditions.map(
                                        (condition, cIndex) => (
                                          <div
                                            className="ca-decisionRow"
                                            key={condition.id}
                                          >
                                            <select
                                              value={
                                                condition.inputName
                                              }
                                              onChange={(event) =>
                                                setDecisions((prev) =>
                                                  prev.map(
                                                    (item, i) =>
                                                      i !== dIndex
                                                        ? item
                                                        : {
                                                            ...item,
                                                            conditions:
                                                              item.conditions.map(
                                                                (
                                                                  current,
                                                                  j
                                                                ) =>
                                                                  j ===
                                                                  cIndex
                                                                    ? {
                                                                        ...current,
                                                                        inputName:
                                                                          event
                                                                            .target
                                                                            .value,
                                                                      }
                                                                    : current
                                                              ),
                                                          }
                                                  )
                                                )
                                              }
                                            >
                                              <option value="">
                                                Input variable
                                              </option>

                                              {variables.map(
                                                (variable) => (
                                                  <option
                                                    key={variable.id}
                                                    value={variable.name}
                                                  >
                                                    {variable.name}
                                                  </option>
                                                )
                                              )}
                                            </select>

                                            <select
                                              value={condition.operator}
                                              onChange={(event) =>
                                                setDecisions((prev) =>
                                                  prev.map(
                                                    (item, i) =>
                                                      i !== dIndex
                                                        ? item
                                                        : {
                                                            ...item,
                                                            conditions:
                                                              item.conditions.map(
                                                                (
                                                                  current,
                                                                  j
                                                                ) =>
                                                                  j ===
                                                                  cIndex
                                                                    ? {
                                                                        ...current,
                                                                        operator:
                                                                          event
                                                                            .target
                                                                            .value,
                                                                      }
                                                                    : current
                                                              ),
                                                          }
                                                  )
                                                )
                                              }
                                            >
                                              {[
                                                ">",
                                                ">=",
                                                "<",
                                                "<=",
                                                "==",
                                                "!=",
                                              ].map((operator) => (
                                                <option key={operator}>
                                                  {operator}
                                                </option>
                                              ))}
                                            </select>

                                            <input
                                              value={
                                                condition.compareValue
                                              }
                                              onChange={(event) =>
                                                setDecisions((prev) =>
                                                  prev.map(
                                                    (item, i) =>
                                                      i !== dIndex
                                                        ? item
                                                        : {
                                                            ...item,
                                                            conditions:
                                                              item.conditions.map(
                                                                (
                                                                  current,
                                                                  j
                                                                ) =>
                                                                  j ===
                                                                  cIndex
                                                                    ? {
                                                                        ...current,
                                                                        compareValue:
                                                                          event
                                                                            .target
                                                                            .value,
                                                                      }
                                                                    : current
                                                              ),
                                                          }
                                                  )
                                                )
                                              }
                                              placeholder="Compare value"
                                            />

                                            <button
                                              className="textButton"
                                              disabled={
                                                decision.conditions
                                                  .length === 1
                                              }
                                              onClick={() =>
                                                setDecisions((prev) =>
                                                  prev.map(
                                                    (item, i) =>
                                                      i !== dIndex
                                                        ? item
                                                        : {
                                                            ...item,
                                                            conditions:
                                                              item.conditions.filter(
                                                                (
                                                                  _,
                                                                  j
                                                                ) =>
                                                                  j !==
                                                                  cIndex
                                                              ),
                                                          }
                                                  )
                                                )
                                              }
                                            >
                                              ×
                                            </button>
                                          </div>
                                        )
                                      )}

                                      <button
                                        className="secondary"
                                        onClick={() =>
                                          setDecisions((prev) =>
                                            prev.map((item, i) =>
                                              i !== dIndex
                                                ? item
                                                : {
                                                    ...item,
                                                    conditions: [
                                                      ...item.conditions,
                                                      {
                                                        id: `${Date.now()}`,
                                                        inputName: "",
                                                        operator: ">",
                                                        compareValue: "",
                                                      },
                                                    ],
                                                  }
                                            )
                                          )
                                        }
                                      >
                                        ＋ Add condition
                                      </button>
                                    </div>
                                  )
                                )}

                                <button
                                  className="secondary"
                                  onClick={() =>
                                    setDecisions((prev) => [
                                      ...prev,
                                      blankDecision(Date.now()),
                                    ])
                                  }
                                >
                                  ＋ Add decision
                                </button>
                              </div>
                            )}

                            {isLoopStructure(structuralTDG) && (
                              <div className="ca-loopBox">
                                <h4>Loop structure settings</h4>

                                <label>
                                  Loop input variable
                                  <select
                                    value={loopConfig.inputName}
                                    onChange={(event) =>
                                      changeLoopConfig({
                                        inputName: event.target.value,
                                      })
                                    }
                                  >
                                    <option value="">
                                      Select input variable
                                    </option>

                                    {variables.map((variable) => (
                                      <option
                                        key={variable.id}
                                        value={variable.name}
                                      >
                                        {variable.name}
                                      </option>
                                    ))}
                                  </select>
                                </label>

                                <label>
                                  Maximum iteration count
                                  <input
                                    type="number"
                                    min="1"
                                    max="50"
                                    value={loopConfig.maxIterations}
                                    onChange={(event) =>
                                      changeLoopConfig({
                                        maxIterations:
                                          event.target.value,
                                      })
                                    }
                                  />
                                </label>

                                <label>
                                  Loop sequence
                                  <select
                                    value={loopConfig.sequence}
                                    onChange={(event) =>
                                      changeLoopConfig({
                                        sequence: event.target.value,
                                      })
                                    }
                                  >
                                    <option value="NOT_INVOLVE_FIRST_IN_SEQUENCE">
                                      Not involve first in sequence
                                    </option>
                                    <option value="FIRST_IN_SEQUENCE">
                                      First in sequence
                                    </option>
                                    <option value="LAST_IN_SEQUENCE">
                                      Last in sequence
                                    </option>
                                    <option value="MIDDLE_IN_SEQUENCE">
                                      Middle in sequence
                                    </option>
                                  </select>
                                </label>
                              </div>
                            )}

                            {!isSelectionStructure(structuralTDG) &&
                              !isLoopStructure(structuralTDG) && (
                                <p className="muted">
                                  This combined mode generates
                                  scenario-labelled cases from the
                                  configured functional inputs.
                                </p>
                              )}

                            <div className="ca-wizardActions">
                              <button
                                className="primary"
                                onClick={saveStructuralConfig}
                              >
                                Save structural configuration
                              </button>
                            </div>
                          </div>
                        )}
                      </section>
                    )}

                    <div className="ca-wizardActions">
                      <button
                        className="secondary"
                        onClick={() => setWizardStep("details")}
                      >
                        Back
                      </button>

                      <button
                        className="primary"
                        onClick={generateCases}
                      >
                        Generate test cases
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {wizardStep === "reference" && (
              <div className="ca-wizardBody">
                <h3>Generated Auto-JAT test cases</h3>

                <p className="muted">
                  Review the generated inputs and condition weights.
                  Expected outputs and expected exceptions are created
                  by running your reference Java solution using the
                  Java grading worker.
                </p>

                <div className="ca-generatedTable">
                  <div className="ca-tableHead">
                    <span>#</span>
                    <span>Type</span>
                    <span>Input values</span>
                    <span>Conditions / coverage</span>
                    <span>Weight</span>
                  </div>

                  {generatedCases.map((testCase) => (
                    <div
                      className="ca-tableRow"
                      key={testCase.id}
                    >
                      <b>{testCase.id}</b>
                      <span>{testCase.category}</span>
                      <code>
                        {testCase.input_text || "(empty)"}
                      </code>
                      <span>
                        {(testCase.inputs || [])
                          .map(
                            (input) =>
                              `${input.inputVariable}: ${input.inputCondition}`
                          )
                          .join(", ") || testCase.title}
                      </span>
                      <span>{testCase.points}</span>
                    </div>
                  ))}
                </div>

                <div className="ca-referenceSource">
                  <h4>Provide the correct Java solution</h4>

                  <div
                    className="ca-sourceMode"
                    role="group"
                    aria-label="Reference solution input method"
                  >
                    <button
                      type="button"
                      className={
                        referenceInputMode === "editor"
                          ? "selected"
                          : ""
                      }
                      onClick={() =>
                        setReferenceInputMode("editor")
                      }
                    >
                      Write in editor
                    </button>

                    <button
                      type="button"
                      className={
                        referenceInputMode === "upload"
                          ? "selected"
                          : ""
                      }
                      onClick={() => {
                        setReferenceInputMode("upload");

                        if (
                          referenceFilename === "Main.java" &&
                          referenceCode.includes(
                            "Write your solution here"
                          )
                        ) {
                          setReferenceCode("");
                          setReferenceFilename("");
                        }
                      }}
                    >
                      Upload .java file
                    </button>
                  </div>

                  {referenceInputMode === "editor" ? (
                    <label>
                      Reference Java solution
                      <textarea
                        className="ca-codeEditor"
                        value={referenceCode}
                        onChange={(event) =>
                          setReferenceCode(event.target.value)
                        }
                        spellCheck="false"
                      />
                    </label>
                  ) : (
                    <>
                      <label className="secondary ca-upload ca-referenceUpload">
                        Choose reference Java file
                        <input
                          type="file"
                          accept=".java,text/x-java-source"
                          onChange={handleReferenceFile}
                        />
                      </label>

                      <div className="ca-uploadedSource">
                        <b>{referenceFilename || "No file selected"}</b>

                        <small>
                          {referenceCode
                            ? `${new Blob([
                                referenceCode,
                              ]).size.toLocaleString()} bytes loaded and ready for execution.`
                            : "Select the lecturer's working .java reference file."}
                        </small>

                        {referenceCode && (
                          <details>
                            <summary>
                              Preview uploaded source
                            </summary>
                            <pre>{referenceCode}</pre>
                          </details>
                        )}
                      </div>
                    </>
                  )}

                  <label className="ca-fileNameField">
                    Java filename
                    <input
                      value={referenceFilename}
                      onChange={(event) =>
                        setReferenceFilename(event.target.value)
                      }
                      placeholder="Main.java"
                    />
                  </label>
                </div>

                <p className="ca-note">
                  The educator solution is executed by the Java grading
                  worker. It is not executed in the browser or the
                  Supabase database.
                </p>

                <div className="ca-wizardActions">
                  <button
                    className="secondary"
                    onClick={() => setWizardStep("tdg")}
                  >
                    Back to TDG
                  </button>

                  <button
                    className="primary"
                    disabled={saving || !referenceCode.trim()}
                    onClick={saveProgrammingQuestion}
                  >
                    {saving
                      ? "Saving and queueing…"
                      : "Save question & run reference solution"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}



