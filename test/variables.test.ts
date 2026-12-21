// The Variables panel's edits (doc/store.ts): variables renamed, copied and deleted with what uses
// them, values set per theme column, and theme columns and axes added, renamed and removed.
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ROOT_ID } from "../src/doc/schema.js";
import {
  addThemeAxis,
  addThemeValue,
  addVariable,
  deleteVariable,
  duplicateVariable,
  getThemes,
  getVariables,
  getVars,
  insert,
  propsOf,
  removeThemeAxis,
  removeThemeValue,
  renameThemeAxis,
  renameThemeValue,
  renameVariable,
  setVariableCell,
  setVariables,
  variableCell,
} from "../src/doc/store.js";

function fixture() {
  const doc = new Y.Doc();
  setVariables(doc, {
    accent: { type: "color", value: "#3366ff" },
    "button-fill": { type: "color", value: "$accent" },
    gap: { type: "number", value: 8 },
  });
  const frame = insert(doc, ROOT_ID, { type: "frame", name: "Card", width: 200, height: 100, fill: "$accent", gap: "$gap" } as never);
  const label = insert(doc, frame, { type: "text", content: "Hi", fill: "$accent" } as never);
  return { doc, frame, label };
}

describe("variables", () => {
  it("adds a variable of a type with a starting value and a unique name", () => {
    const doc = new Y.Doc();
    expect(addVariable(doc, "color")).toBe("color");
    expect(addVariable(doc, "color")).toBe("color-2");
    expect(addVariable(doc, "boolean", "liked")).toBe("liked");
    expect(getVariables(doc)).toEqual({ color: { type: "color", value: "#000000" }, "color-2": { type: "color", value: "#000000" }, liked: { type: "boolean", value: false } });
  });

  it("renames a variable and every reference to it: layers and other variables", () => {
    const { doc, frame, label } = fixture();
    renameVariable(doc, "accent", "brand");
    expect(Object.keys(getVariables(doc)).sort()).toEqual(["brand", "button-fill", "gap"]);
    expect(propsOf(doc, frame).fill).toBe("$brand");
    expect(propsOf(doc, label).fill).toBe("$brand");
    expect(getVariables(doc)["button-fill"]!.value).toBe("$brand");
    expect(() => renameVariable(doc, "brand", "gap")).toThrow(/already/);
    expect(() => renameVariable(doc, "brand", "$x")).toThrow(/Bad variable name/);
  });

  it("copies a variable with its theme values", () => {
    const { doc } = fixture();
    addThemeValue(doc);
    setVariableCell(doc, "accent", "#ffffff", "Theme", "Dark");
    const copy = duplicateVariable(doc, "accent");
    expect(copy).toBe("accent-copy");
    expect(getVariables(doc)[copy]).toEqual(getVariables(doc).accent);
  });

  it("deletes a variable, leaving what used it with its value", () => {
    const { doc, frame } = fixture();
    deleteVariable(doc, "accent");
    expect(getVariables(doc).accent).toBeUndefined();
    expect(propsOf(doc, frame).fill).toBe("#3366ff");
    expect(getVariables(doc)["button-fill"]!.value).toBe("#3366ff");
    expect(propsOf(doc, frame).gap).toBe("$gap");
  });
});

describe("theme columns", () => {
  it("starts with Light and Dark, sets a column's value, and goes back to one value when they agree", () => {
    const { doc } = fixture();
    expect(addThemeValue(doc)).toBe("Theme");
    expect(getThemes(doc)).toEqual({ Theme: ["Light", "Dark"] });
    setVariableCell(doc, "accent", "#ffffff", "Theme", "Dark");
    expect(variableCell(doc, "accent", "Theme", "Light")).toBe("#3366ff");
    expect(variableCell(doc, "accent", "Theme", "Dark")).toBe("#ffffff");
    expect(getVars(doc).accent).toBe("#3366ff");
    setVariableCell(doc, "accent", "#3366ff", "Theme", "Dark");
    expect(getVariables(doc).accent!.value).toBe("#3366ff");
  });

  it("adds, renames and removes a column, with the values and the frames that chose it", () => {
    const { doc, frame } = fixture();
    addThemeValue(doc);
    addThemeValue(doc, "Theme");
    expect(getThemes(doc).Theme).toEqual(["Light", "Dark", "Theme 3"]);
    setVariableCell(doc, "gap", 12, "Theme", "Dark");
    insertTheme(doc, frame, { Theme: "Dark" });
    renameThemeValue(doc, "Theme", "Dark", "Night");
    expect(getThemes(doc).Theme).toEqual(["Light", "Night", "Theme 3"]);
    expect(variableCell(doc, "gap", "Theme", "Night")).toBe(12);
    expect(propsOf(doc, frame).theme).toEqual({ Theme: "Night" });
    removeThemeValue(doc, "Theme", "Night");
    expect(getThemes(doc).Theme).toEqual(["Light", "Theme 3"]);
    expect(propsOf(doc, frame).theme).toBeUndefined();
    expect(getVariables(doc).gap!.value).toBe(8);
  });

  it("removing the first column makes the next the default, keeping its own values", () => {
    const { doc } = fixture();
    addThemeValue(doc);
    setVariableCell(doc, "accent", "#000000", "Theme", "Light");
    setVariableCell(doc, "accent", "#ffffff", "Theme", "Dark");
    removeThemeValue(doc, "Theme", "Light");
    expect(getThemes(doc).Theme).toEqual(["Dark"]);
    expect(getVars(doc).accent).toBe("#ffffff");
  });

  it("adds, renames and removes an axis; variables keep their default's value", () => {
    const { doc, frame } = fixture();
    addThemeValue(doc);
    const axis = addThemeAxis(doc);
    expect(axis).toBe("Axis");
    expect(getThemes(doc)).toEqual({ Theme: ["Light", "Dark"], Axis: ["Default", "Alternate"] });
    setVariableCell(doc, "gap", 4, "Axis", "Default");
    setVariableCell(doc, "gap", 24, "Axis", "Alternate");
    insertTheme(doc, frame, { Axis: "Alternate", Theme: "Dark" });
    renameThemeAxis(doc, "Axis", "Device");
    expect(Object.keys(getThemes(doc))).toEqual(["Theme", "Device"]);
    expect(propsOf(doc, frame).theme).toEqual({ Device: "Alternate", Theme: "Dark" });
    expect(variableCell(doc, "gap", "Device", "Alternate")).toBe(24);
    removeThemeAxis(doc, "Device");
    expect(getThemes(doc)).toEqual({ Theme: ["Light", "Dark"] });
    expect(getVariables(doc).gap!.value).toBe(4);
    expect(propsOf(doc, frame).theme).toEqual({ Theme: "Dark" });
  });
});

function insertTheme(doc: Y.Doc, id: string, theme: Record<string, string>) {
  doc.transact(() => {
    const rec = doc.getMap("nodes").get(id) as Y.Map<unknown>;
    rec.set("theme", theme);
  });
}
