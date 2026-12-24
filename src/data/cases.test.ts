import { describe, expect, test } from "vitest"
import { answerFor, CASES, fixed } from "./cases"
import { lessonById } from "./lessons"

test("case ids and titles are unique", () => {
  expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length)
  expect(new Set(CASES.map((c) => c.title)).size).toBe(CASES.length)
})

describe.each(CASES.map((c) => [c.id, c] as const))("%s", (_, c) => {
  test("has exactly one line to fix, and no marks left in the text", () => {
    expect(c.manifest.filter((l) => l.mark === "fault")).toHaveLength(1)
    for (const { text } of c.manifest) expect(text).not.toMatch(/#[!~]/)
  })

  test("the fix changes the manifest", () => {
    expect(fixed(c).some((l) => l.added)).toBe(true)
    // the fix sits at the depth of the line it replaces
    const indent = (text: string) => /^ */.exec(text)![0].length
    const fault = c.manifest.find((l) => l.mark === "fault")!
    expect(indent(c.fix[0])).toBe(indent(fault.text))
  })

  test("every answer about a line belongs to a line that can be clicked and isn't the fault", () => {
    for (const key of Object.keys(c.near)) {
      const lines = c.manifest.filter((l) => !l.mark && (l.text === key || l.text.trim() === key))
      expect(lines.length, key).toBeGreaterThan(0)
      expect(answerFor(c, lines[0])).toBeTruthy()
    }
  })

  test("leads to a lesson step that exists", () => {
    expect(lessonById(c.watch.lesson)?.steps[c.watch.step - 1], `${c.watch.lesson}/${c.watch.step}`).toBeDefined()
  })

  test("has a description that fits a search result", () => {
    expect(c.description.length).toBeGreaterThanOrEqual(110)
    expect(c.description.length).toBeLessThanOrEqual(160)
  })
})
