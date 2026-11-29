// Auto-JAT / faSt-Gen test-data helpers adapted from APAS ManageAssignments.js.
// This module generates deterministic input-condition coverage metadata plus randomized values.

export const FUNCTIONAL_TDG_OPTIONS = [
  "None",
  "General (Sequential)",
  "Array or iteration",
  "Array of Object or Vector",
  "Sentinel Loop - Loop variable as input",
  "Counter Loop - Loop variable as input",
];

export const STRUCTURAL_TDG_OPTIONS = [
  "None",
  "Selection Control Structure",
  "Sentinel loop control structure",
  "Counter loop control structure",
  "Sentinel loop + selection control structure (consecutive)",
  "Sentinel loop + selection control structure (Nested)",
  "Counter loop + selection control structure (consecutive)",
  "Counter loop + selection control structure (Nested)",
];

export const emptyVariable = (index) => ({
  id: `input-${index + 1}`,
  name: `input ${index + 1}`,
  typeOfVariable: "",
  type: "",
  category: "",
  relation: "",
  r1: "",
  r2: "",
  s1: "",
  weights: {},
  arraySize: 1,
});

export function conditionSet(row) {
  const t = row.typeOfVariable;
  const c = row.category;
  if (t === "Numeric" && c === "Global") return ["Vb", "Vulb-left", "Vulb-right", "IL"];
  if (t === "Numeric" && ["Positive", "Negative"].includes(c)) return ["Vb", "Vulb", "IVulb", "IL"];
  if (t === "Numeric" && c === "Range") return ["Vb-Range1", "Vb-Range2", "Vulb", "IVulb-Range1", "IVulb-Range2", "IL"];
  if (t === "Numeric" && c === "Specific") return ["Vb", "IVulb-left", "IVulb-right", "IL"];
  if (t === "Character" && c === "Global") return ["Vb"];
  if (t === "Character" && c === "Specific") return ["Vb", "IVb"];
  if (t === "String" && c === "Global") return ["Vb"];
  if (t === "String" && c === "Specific") return ["Vb", "IVb"];
  if (t === "Boolean" && c === "Global") return ["Vb", "IL"];
  if (t === "Boolean" && c === "Specific") return ["Vb", "IVb", "IL"];
  return [];
}

export function validateVariable(row) {
  if (!row.name?.trim() || !row.relation || !row.typeOfVariable || !row.category) return "Complete the name, data type, category and output relation.";
  if (row.typeOfVariable === "Numeric" && !row.type) return "Choose a numeric subtype.";
  if (row.category === "Range") {
    const a = Number(row.r1); const b = Number(row.r2);
    if (row.r1 === "" || row.r2 === "" || !Number.isFinite(a) || !Number.isFinite(b) || a >= b) return "Range requires two numbers and the first must be lower than the second.";
    if (row.type === "byte" && (a < -128 || b > 127 || !Number.isInteger(a) || !Number.isInteger(b))) return "Byte ranges must use whole numbers between -128 and 127.";
    if (row.type === "integer" && (!Number.isInteger(a) || !Number.isInteger(b) || a < -10000 || b > 10000)) return "Integer ranges must use whole numbers between -10000 and 10000.";
    if (row.type === "real_number" && (a < -10000 || b > 10000)) return "Real-number ranges must stay between -10000 and 10000.";
  }
  if (row.category === "Specific") {
    if (row.typeOfVariable === "Boolean" && typeof row.s1 !== "boolean") return "Choose true or false for this Boolean input.";
    if (row.typeOfVariable === "Numeric" && (row.s1 === "" || !Number.isFinite(Number(row.s1)))) return "Enter a valid specific numeric value.";
    if (row.typeOfVariable === "Numeric" && row.type === "integer" && !Number.isInteger(Number(row.s1))) return "Specific integer values must be whole numbers.";
    if (row.typeOfVariable === "Numeric" && row.type === "byte" && (Number(row.s1) < -128 || Number(row.s1) > 127 || !Number.isInteger(Number(row.s1)))) return "Specific byte values must be whole numbers between -128 and 127.";
    if (row.typeOfVariable === "Numeric" && row.type === "integer" && (Number(row.s1) < -10000 || Number(row.s1) > 10000)) return "Specific integer values must be between -10000 and 10000 for Auto-JAT boundary generation.";
    if (row.typeOfVariable === "Numeric" && row.type === "real_number" && (Number(row.s1) < -10000 || Number(row.s1) > 10000)) return "Specific real-number values must be between -10000 and 10000 for Auto-JAT boundary generation.";
    if (row.typeOfVariable === "Character" && (typeof row.s1 !== "string" || row.s1.length !== 1)) return "Enter exactly one character.";
    if (row.typeOfVariable === "String" && (typeof row.s1 !== "string" || row.s1.length === 0)) return "Enter a specific string.";
  }
  if (!conditionSet(row).length) return "This data type and value category do not have an Auto-JAT condition set.";
  return "";
}

const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const randFloat = (min, max) => +(Math.random() * (max - min) + min).toFixed(2);
const randString = (len) => Array.from({ length: len }, () => "abcdefghijklmnopqrstuvwxyz"[randInt(0, 25)]).join("");

// Value bands mirror APAS's generateValueBySchema implementation.
export function generateValueBySchema(row, cond) {
  const t = row.typeOfVariable; const c = row.category; const n = row.type;
  const r1 = Number(row.r1); const r2 = Number(row.r2); const s1 = row.s1;
  if (t === "Numeric" && c === "Global") {
    if (n === "integer") { if (cond === "Vb") return randInt(-10, 10); if (cond === "Vulb-left") return randInt(-20000, -10000); if (cond === "Vulb-right") return randInt(10000, 20000); if (cond === "IL") return randString(6); }
    if (n === "real_number") { if (cond === "Vb") return randFloat(-10, 10); if (cond === "Vulb-left") return randFloat(-20000, -10000); if (cond === "Vulb-right") return randFloat(10000, 20000); if (cond === "IL") return randString(6); }
    if (n === "byte") { if (cond === "Vb") return randInt(-10, 10); if (cond === "Vulb-left") return randInt(-128, -11); if (cond === "Vulb-right") return randInt(11, 127); if (cond === "IL") return randString(3); }
  }
  if (t === "Numeric" && c === "Positive") {
    if (n === "integer") { if (cond === "Vb") return randInt(1, 10); if (cond === "IVulb") return randInt(-20000, 0); if (cond === "Vulb") return randInt(10000, 20000); if (cond === "IL") return randString(6); }
    if (n === "real_number") { if (cond === "Vb") return randFloat(1, 10); if (cond === "IVulb") return randFloat(-20000, 0); if (cond === "Vulb") return randFloat(10000, 20000); if (cond === "IL") return randString(6); }
    if (n === "byte") { if (cond === "Vb") return randInt(1, 10); if (cond === "IVulb") return randInt(-128, 0); if (cond === "Vulb") return randInt(11, 127); if (cond === "IL") return randString(3); }
  }
  if (t === "Numeric" && c === "Negative") {
    if (n === "integer") { if (cond === "Vb") return randInt(-10, -1); if (cond === "Vulb") return randInt(-20000, -10000); if (cond === "IVulb") return randInt(10000, 20000); if (cond === "IL") return randString(6); }
    if (n === "real_number") { if (cond === "Vb") return randFloat(-10, -1); if (cond === "Vulb") return randFloat(-20000, -10000); if (cond === "IVulb") return randFloat(0, 20000); if (cond === "IL") return randString(6); }
    if (n === "byte") { if (cond === "Vb") return randInt(-10, -1); if (cond === "Vulb") return randInt(-128, -11); if (cond === "IVulb") return randInt(0, 127); if (cond === "IL") return randString(3); }
  }
  if (t === "Numeric" && c === "Range") {
    if (cond === "Vb-Range1") return r1;
    if (cond === "Vb-Range2") return r2;
    if (cond === "Vulb") return n === "real_number" ? (r1 + r2) / 2 : Math.floor((r1 + r2) / 2);
    if (n === "integer") { if (cond === "IVulb-Range1") return randInt(-10000, r1); if (cond === "IVulb-Range2") return randInt(r2, 10000); }
    if (n === "real_number") { if (cond === "IVulb-Range1") return randFloat(-10000, r1); if (cond === "IVulb-Range2") return randFloat(r2, 10000); }
    if (n === "byte") { if (cond === "IVulb-Range1") return randInt(-128, r1); if (cond === "IVulb-Range2") return randInt(r2, 127); }
    if (cond === "IL") return randString(6);
  }
  if (t === "Numeric" && c === "Specific") {
    if (cond === "Vb") return n === "integer" || n === "byte" ? Number(s1) : Number(s1);
    if (n === "integer" || n === "byte") { if (cond === "IVulb-left") return randInt(n === "byte" ? -128 : -10000, Number(s1)); if (cond === "IVulb-right") return randInt(Number(s1), n === "byte" ? 127 : 10000); }
    if (n === "real_number") { if (cond === "IVulb-left") return randFloat(-10000, Number(s1)); if (cond === "IVulb-right") return randFloat(Number(s1), 10000); }
    if (cond === "IL") return randString(6);
  }
  if (t === "Character" && c === "Global" && cond === "Vb") return randString(1);
  if (t === "Character" && c === "Specific") { if (cond === "Vb") return s1; if (cond === "IVb") { let value = randString(1); if (value === s1) value = s1 === "x" ? "y" : "x"; return value; } }
  if (t === "String" && c === "Global" && cond === "Vb") return randString(6);
  if (t === "String" && c === "Specific") { if (cond === "Vb") return s1; if (cond === "IVb") { let value = randString(6); if (value === s1) value = `${s1}x`; return value; } }
  if (t === "Boolean" && c === "Global") { if (cond === "Vb") return Math.random() < 0.5; if (cond === "IL") return randString(5); }
  if (t === "Boolean" && c === "Specific") { if (cond === "Vb") return s1; if (cond === "IVb") return !s1; if (cond === "IL") return randString(5); }
  return null;
}

const toInputToken = (value) => typeof value === "boolean" ? String(value) : String(value ?? "");
export function generateFunctionalCases(rows, { functionalTDG = "General (Sequential)", maxCases = 1500 } = {}) {
  const prepared = rows.map((row) => ({ ...row, generatedSet: conditionSet(row), weights: { ...(row.weights || {}) } }));
  const sets = prepared.map((r) => r.generatedSet);
  const count = sets.reduce((n, set) => n * set.length, 1);
  if (!prepared.length || sets.some((set) => !set.length)) throw new Error("Configure every input variable before generating test data.");
  if (count > maxCases) throw new Error(`This schema creates ${count} combinations. Reduce the number of inputs or conditions (maximum ${maxCases} test cases per generation).`);
  const combinations = sets.reduce((combos, set) => combos.flatMap((combo) => set.map((condition) => [...combo, condition])), [[]]);
  return combinations.map((combo, index) => {
    const inputs = prepared.map((row, i) => {
      const condition = combo[i];
      const raw = generateValueBySchema(row, condition);
      const size = Math.max(1, Math.min(50, Number(row.arraySize) || 1));
      const isCollection = functionalTDG === "Array or iteration" || functionalTDG === "Array of Object or Vector";
      const value = isCollection && row.isArray ? Array.from({ length: size }, (_, j) => typeof raw === "number" ? (row.type === "integer" || row.type === "byte" ? Number(raw) + j : Number((Number(raw) + j).toFixed(2))) : typeof raw === "boolean" ? raw : `${raw}${j || ""}`) : raw;
      const weight = Number(row.weights?.[condition] ?? 1);
      return { inputVariable: row.name, inputCondition: condition, value, weight, relation: row.relation };
    });
    const tokens = inputs.flatMap((input) => Array.isArray(input.value) ? input.value.map(toInputToken) : [toInputToken(input.value)]);
    const inputText = tokens.join(" ");
    return {
      id: index + 1,
      title: `Functional case ${index + 1}`,
      category: "functional",
      inputs,
      input_text: inputText,
      expectedOutput: "",
      points: inputs.reduce((sum, item) => sum + Math.max(0, Number(item.weight) || 0), 0),
      meta: { functionalTDG, inputConditions: combo, variableRelations: prepared.map((r) => ({ name: r.name, relation: r.relation })) },
    };
  });
}

export function generateStructuralCases({ structuralTDG, functionalCases = [], schemaRows = [], decisions = [], loopConfig = {} }) {
  if (!structuralTDG || structuralTDG === "None") return [];
  // APAS's original assignment screen exposed structural choices but stored an empty
  // structuralTestCases placeholder. These schema-derived baseline cases let Eduvia
  // generate useful educator scenarios without claiming source-code path analysis.
  const schemaSeed = schemaRows.map((row) => {
    const condition = conditionSet(row)[0];
    return { inputVariable: row.name, inputCondition: condition || "Vb", value: condition ? generateValueBySchema(row, condition) : "", weight: Number(row.weights?.[condition] ?? 1), relation: row.relation };
  });
  const schemaSeedText = schemaSeed.flatMap((input) => Array.isArray(input.value) ? input.value : [input.value]).map(toInputToken).join(" ");
  const base = functionalCases.length ? functionalCases : [{ id: 1, inputs: schemaSeed, input_text: schemaSeedText, points: schemaSeed.reduce((sum, input) => sum + Math.max(0, input.weight || 0), 0) || 1 }];
  const hasSelection = structuralTDG.includes("Selection Control Structure") || structuralTDG.includes("selection control structure");
  const hasLoop = structuralTDG.toLowerCase().includes("loop");
  const cases = [];
  if (hasSelection && decisions.length) {
    decisions.forEach((decision, decisionIndex) => {
      const first = base[0];
      (decision.conditions || []).forEach((condition, conditionIndex) => {
        [true, false].forEach((target) => {
          const cloned = (first.inputs || []).map((input) => ({ ...input }));
          const variableIndex = cloned.findIndex((input) => input.inputVariable === condition.inputName);
          if (variableIndex >= 0) {
            const value = conditionValue(condition, target);
            cloned[variableIndex] = { ...cloned[variableIndex], value, inputCondition: target ? "Decision-true" : "Decision-false" };
          }
          const id = cases.length + 1;
          cases.push({ id, title: `${decision.name || `Decision ${decisionIndex + 1}`} · ${condition.inputName} ${target ? "true" : "false"}`, category: "structural", inputs: cloned, input_text: cloned.flatMap((x) => Array.isArray(x.value) ? x.value : [x.value]).map(toInputToken).join(" "), expectedOutput: "", points: 1, meta: { structuralTDG, decision: decision.name, conditionIndex, expectedDecisionOutcome: target } });
        });
      });
    });
  }
  if (hasLoop) {
    const counts = [0, 1, 2, Math.max(3, Number(loopConfig.maxIterations) || 5)];
    const sequence = loopConfig.sequence || "NOT_INVOLVE_FIRST_IN_SEQUENCE";
    for (const count of counts) {
      const baseCase = base[Math.min(cases.length, base.length - 1)] || base[0];
      const cloned = (baseCase.inputs || []).map((input) => ({ ...input }));
      const loopIndex = cloned.findIndex((input) => input.inputVariable === loopConfig.inputName);
      if (loopIndex >= 0) {
        const original = cloned[loopIndex].value;
        cloned[loopIndex] = { ...cloned[loopIndex], value: Array.from({ length: Math.max(0, count) }, (_, i) => typeof original === "number" ? original + i : `${original}${i || ""}`), inputCondition: `Loop-${count}` };
      }
      const id = cases.length + 1;
      cases.push({ id, title: `${structuralTDG} · ${count} iteration scenario`, category: "structural", inputs: cloned, input_text: cloned.flatMap((x) => Array.isArray(x.value) ? x.value : [x.value]).map(toInputToken).join(" "), expectedOutput: "", points: 1, meta: { structuralTDG, loopCount: count, sequence } });
    }
  }
  if (!cases.length) {
    base.slice(0, Math.min(4, base.length)).forEach((test, index) => cases.push({ ...test, id: index + 1, title: `${structuralTDG} · coverage scenario ${index + 1}`, category: "structural", expectedOutput: "", points: 1, meta: { ...(test.meta || {}), structuralTDG } }));
  }
  return cases;
}

function conditionValue(condition, target) {
  const n = Number(condition.compareValue);
  switch (condition.operator) {
    case ">": return target ? n + 1 : n;
    case ">=": return target ? n : n - 1;
    case "<": return target ? n - 1 : n;
    case "<=": return target ? n : n + 1;
    case "==": return target ? condition.compareValue : `${condition.compareValue}_other`;
    case "!=": return target ? `${condition.compareValue}_other` : condition.compareValue;
    default: return target ? condition.compareValue : "";
  }
}
