import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"
import App from "./App"
import { CASES } from "./data/cases"
import { useProgress } from "./progress"
import { useApp } from "./store"

vi.spyOn(window, "scrollTo").mockImplementation(() => {}) // jsdom has none

const open = (path: string) => {
  window.history.replaceState(null, "", path)
  render(<App />)
}

beforeEach(() => {
  window.localStorage.clear()
  useProgress.setState({ lessons: [], cases: [], path: null })
  useApp.setState({ page: "home" })
})

test("the practice page lists every case and marks the solved ones", () => {
  useProgress.setState({ cases: [CASES[0].id] })
  open("/practice")
  const page = screen.getByRole("main", { name: "Practice on a broken cluster" })
  expect(within(page).getAllByRole("link")).toHaveLength(CASES.length)
  expect(within(page).getByText(`1 of ${CASES.length} solved`)).toBeTruthy()
  expect(within(page).getAllByText("(solved)")).toHaveLength(1)
})

test("a wrong line gets an answer, the right one solves the case and leads to the lesson", async () => {
  const user = userEvent.setup()
  open("/practice/service-finds-no-pods")
  await user.click(screen.getByRole("button", { name: "targetPort: 8080" }))
  expect(screen.getByRole("status").textContent).toContain("EndpointSlice is empty")
  expect(useProgress.getState().cases).toEqual([])

  await user.click(screen.getByRole("button", { name: "app: web-app" }))
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "That's it" }))
  const fixed = screen.getByRole("list", { name: "Fixed manifest" })
  expect(within(fixed).getByText("removed:")).toBeTruthy()
  expect(within(fixed).getByText("added:")).toBeTruthy()
  expect(JSON.parse(window.localStorage.getItem("kubelearn-progress")!).cases).toEqual(["service-finds-no-pods"])

  await user.click(screen.getByRole("link", { name: /^Watch it/ }))
  expect(window.location.pathname).toBe("/pod-calls-service/2")
})

test("showing the answer doesn't count as solving it", async () => {
  const user = userEvent.setup()
  open("/practice/wrong-target-port")
  await user.click(screen.getByRole("button", { name: "Show the answer" }))
  expect(screen.getByRole("heading", { name: "This is the line" })).toBeTruthy()
  expect(useProgress.getState().cases).toEqual([])
})

test("a command prints its output when it is run", async () => {
  const user = userEvent.setup()
  open("/practice/wrong-target-port")
  expect(screen.queryByText(/listening on/)).toBeNull()
  await user.click(screen.getByRole("button", { name: "kubectl logs deploy/web" }))
  expect(screen.getByText(/listening on 0.0.0.0:8080/)).toBeTruthy()
})

test("the arrow keys move between lines and skip the separator", async () => {
  const user = userEvent.setup()
  open("/practice/service-finds-no-pods")
  const last = screen.getByRole("button", { name: "targetPort: 8080" })
  act(() => last.focus())
  await user.keyboard("{ArrowDown}")
  expect(document.activeElement?.textContent).toBe("apiVersion: apps/v1")
  await user.keyboard("{ArrowUp}")
  expect(document.activeElement).toBe(last)
})

test("the next case starts fresh", async () => {
  const user = userEvent.setup()
  open("/practice/service-finds-no-pods")
  await user.click(screen.getByRole("button", { name: "app: web-app" }))
  await user.click(screen.getByRole("link", { name: "Next case" }))
  expect(window.location.pathname).toBe("/practice/wrong-target-port")
  expect(screen.getByRole("button", { name: "Give me a hint" })).toBeTruthy()
})

test("a lesson's summary offers the cases it explains", () => {
  open("/pending-pod/summary")
  expect(screen.getByRole("link", { name: "Nothing fits this Pod" }).getAttribute("href")).toBe("/practice/cpu-without-the-m")
})

test("a case that doesn't exist is not found", () => {
  open("/practice/nope")
  expect(screen.getByRole("main", { name: "Page not found" })).toBeTruthy()
})
