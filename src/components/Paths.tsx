import { useEffect, useRef } from "react"
import { lessonById } from "../data/lessons"
import { PATHS } from "../data/paths"
import { useProgress } from "../progress"
import { lessonPath } from "../route"
import { Icon } from "./Icon"
import { Link } from "./Link"

export function Paths() {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const finished = useProgress((s) => s.lessons)
  const follow = useProgress((s) => s.follow)

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
  }, [])

  return (
    <main className="library" aria-labelledby="paths-title">
      <div className="library-inner">
        <header className="library-head">
          <h1 id="paths-title" ref={headingRef} tabIndex={-1} className="library-title">Learning paths</h1>
          <p className="library-lead">
            Lessons in an order that builds up. What you finish is remembered in this browser, with no account.
          </p>
        </header>
        {PATHS.map((path) => {
          const lessons = path.lessons.map((id) => lessonById(id)!)
          const done = lessons.filter((l) => finished.includes(l.id)).length
          const next = lessons.find((l) => !finished.includes(l.id))
          return (
            <section key={path.id} className="path" aria-labelledby={`path-${path.id}`}>
              <header className="path-head">
                <h2 id={`path-${path.id}`} className="library-group-title">{path.title}</h2>
                <p className="path-goal">{path.goal}</p>
                <p className="path-done">{done ? `${done} of ${lessons.length} finished` : `${lessons.length} lessons`}</p>
                <Link className={next ? "btn primary" : "btn"} to={lessonPath((next ?? lessons[0]).id)} onClick={() => follow(path.id)}>
                  {next ? (done ? "Continue" : "Start") : "Start over"}
                  <span className="sr-only">: {path.title}</span>
                </Link>
              </header>
              <ol className="path-lessons">
                {lessons.map((lesson, i) => {
                  const isDone = finished.includes(lesson.id)
                  return (
                    <li key={lesson.id} className="path-lesson" data-done={isDone || undefined} data-next={(done > 0 && lesson === next) || undefined}>
                      <span className="path-n">{isDone ? <Icon name="check" size={13} /> : i + 1}</span>
                      <div>
                        <Link className="lesson-link" to={lessonPath(lesson.id)} onClick={() => follow(path.id)}>{lesson.title}</Link>
                        {isDone && <span className="sr-only"> (finished)</span>}
                        <p className="lesson-sub">{lesson.subtitle}</p>
                      </div>
                    </li>
                  )
                })}
              </ol>
            </section>
          )
        })}
      </div>
    </main>
  )
}
