import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"
import App from "./App"
import { lessonById } from "./data/lessons"
import { PATHS } from "./data/paths"
import { useProgress } from "./progress"
import { useApp } from "./store"

vi.spyOn(window, "scrollTo").mockImplementation(() => {}) // jsdom has none

const open = (path: string) => {
  window.history.replaceState(null, "", path)
  render(<App />)
}
const details = () => screen.getByRole("complementary", { name: "Details" })

beforeEach(() => {
  window.localStorage.clear()
  useProgress.setState({ lessons: [], cases: [], path: null })
  useApp.setState({ page: "home" })
})

test("every path holds lessons that exist, each once", () => {
  for (const path of PATHS) {
    expect(new Set(path.lessons).size, path.id).toBe(path.lessons.length)
    for (const id of path.lessons) expect(lessonById(id), `${path.id}: ${id}`).toBeDefined()
  }
})

test("following a path makes its next lesson the next one", async () => {
  const user = userEvent.setup()
  open("/paths")
  const [first, second] = PATHS[0].lessons.map((id) => lessonById(id)!)
  await user.click(screen.getByRole("link", { name: `Start: ${PATHS[0].title}` }))
  expect(window.location.pathname).toBe(`/${first.id}`)
  expect(within(details()).getByText(new RegExp(`lesson 1 of ${PATHS[0].lessons.length}`))).toBeTruthy()

  act(() => useApp.getState().goToStep(first.steps.length - 1))
  act(() => useApp.getState().nextStep())
  await user.click(within(details()).getByRole("button", { name: "Next lesson" }))
  expect(window.location.pathname).toBe(`/${second.id}`)
})

test("a finished lesson is remembered, and the path continues after it", async () => {
  open("/deploy-an-app/7")
  act(() => useApp.getState().nextStep())
  expect(JSON.parse(window.localStorage.getItem("kubelearn-progress")!).lessons).toEqual(["deploy-an-app"])
  act(() => useApp.getState().showPaths())
  const path = screen.getByRole("region", { name: PATHS[0].title })
  expect(within(path).getByText(`1 of ${PATHS[0].lessons.length} finished`)).toBeTruthy()
  expect(within(path).getByRole("link", { name: /^Continue/ }).getAttribute("href")).toBe(`/${PATHS[0].lessons[1]}`)
})

test("opening a link to a summary doesn't count as finishing the lesson", () => {
  open("/oom-killed/summary")
  expect(screen.getByText("Lesson complete")).toBeTruthy()
  expect(useProgress.getState().lessons).toEqual([])
})

test("the last lesson of a path leads back to the paths", () => {
  const path = PATHS[0]
  useProgress.getState().follow(path.id)
  open(`/${path.lessons.at(-1)}/summary`)
  expect(within(details()).getByText(`That was the last lesson of ${path.title}.`)).toBeTruthy()
  expect(within(details()).getByRole("link", { name: "All paths" }).getAttribute("href")).toBe("/paths")
})
