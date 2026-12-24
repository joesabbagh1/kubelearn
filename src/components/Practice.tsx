import { useEffect, useRef } from "react"
import { CASES } from "../data/cases"
import { useProgress } from "../progress"
import { casePath } from "../route"
import { Icon } from "./Icon"
import { Link } from "./Link"

export function Practice() {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const solved = useProgress((s) => s.cases)
  const done = CASES.filter((c) => solved.includes(c.id)).length

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
  }, [])

  return (
    <main className="library" aria-labelledby="practice-title">
      <div className="library-inner">
        <header className="library-head">
          <h1 id="practice-title" ref={headingRef} tabIndex={-1} className="library-title">Practice on a broken cluster</h1>
          <p className="library-lead">
            {CASES.length} setups with one mistake each. Read what kubectl says, click the line that causes it, and see why it breaks.
          </p>
          {done > 0 && <p className="library-done">{done} of {CASES.length} solved</p>}
        </header>
        <ol className="case-list">
          {CASES.map((c, i) => (
            <li key={c.id} className="case-item">
              <span className="case-n" data-done={solved.includes(c.id) || undefined}>
                {solved.includes(c.id) ? <Icon name="check" size={14} /> : i + 1}
              </span>
              <div>
                <h2 className="case-name">
                  <Link className="case-link" to={casePath(c.id)}>{c.title}</Link>
                  {solved.includes(c.id) && <span className="sr-only"> (solved)</span>}
                </h2>
                <p className="case-report">{c.report}</p>
              </div>
              <span className="case-symptom">{c.symptom}</span>
            </li>
          ))}
        </ol>
      </div>
    </main>
  )
}
