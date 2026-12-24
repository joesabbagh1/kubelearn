import { Button } from "@ui-sdk/react/button"
import { type KeyboardEvent, useEffect, useRef, useState } from "react"
import { answerFor, CASES, type Case, fixed } from "../data/cases"
import { lessonById } from "../data/lessons"
import { sentence } from "../data/text"
import { useProgress } from "../progress"
import { casePath, lessonPath, PRACTICE_PATH } from "../route"
import { openInXray, xrayUrl } from "../xray"
import { Icon } from "./Icon"
import { Link } from "./Link"

/** The commands someone would run next. Each prints its output when it is run. */
function Terminal({ evidence }: { evidence: Case["evidence"] }) {
  const [run, setRun] = useState<number[]>([])
  return (
    <section className="terminal" aria-labelledby="evidence-title">
      <h2 id="evidence-title" className="case-h2">What the cluster says</h2>
      <p className="case-help">Press a command to run it.</p>
      <ul>
        {evidence.map(({ command, output }, i) => {
          const open = run.includes(i)
          return (
            <li key={command}>
              <button
                type="button"
                className="term-cmd"
                aria-expanded={open}
                onClick={() => setRun(open ? run.filter((n) => n !== i) : [...run, i])}
              >
                <Icon name={open ? "down" : "play"} size={11} />
                <code>{command}</code>
              </button>
              {open && <pre className="term-out" tabIndex={0} aria-label="Output">{output || "(no output)"}</pre>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const blank = (text: string) => !text.trim() || text.trim() === "---"

/** The manifest, one button a line. Tab reaches it once; the arrow keys move between lines. */
function Manifest({ lines, wrong, onPick }: { lines: Case["manifest"]; wrong: number[]; onPick: (index: number) => void }) {
  const [at, setAt] = useState(0)
  const listRef = useRef<HTMLOListElement>(null)

  const move = (e: KeyboardEvent, index: number) => {
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0
    if (!by) return
    e.preventDefault()
    let next = index + by
    while (lines[next] && blank(lines[next].text)) next += by
    if (!lines[next]) return
    setAt(next)
    listRef.current?.querySelector<HTMLElement>(`[data-line="${next}"]`)?.focus()
  }

  return (
    <ol ref={listRef} className="manifest" aria-label="Manifest lines">
      {lines.map(({ text }, i) => (
        <li key={i} data-wrong={wrong.includes(i) || undefined}>
          <span className="ln" aria-hidden="true">{i + 1}</span>
          {blank(text) ? (
            <span className="line">{text || " "}</span>
          ) : (
            <button type="button" className="line" data-line={i} tabIndex={i === at ? 0 : -1} onFocus={() => setAt(i)} onKeyDown={(e) => move(e, i)} onClick={() => onPick(i)}>
              {text}
              {wrong.includes(i) && <span className="sr-only"> (not this one)</span>}
            </button>
          )}
        </li>
      ))}
    </ol>
  )
}

/** The manifest once it is solved: the faulty line struck out, with the fix under it. */
function Diff({ of }: { of: Case }) {
  const after = fixed(of)
  const fault = of.manifest.find((l) => l.mark === "fault")!
  // the fault goes just above the first added line, unless the fix keeps it
  const first = after.findIndex((l) => l.added)
  const rows = of.fix.includes(fault.text) ? after.map((l) => ({ ...l, removed: false })) : [
    ...after.slice(0, first).map((l) => ({ ...l, removed: false })),
    { text: fault.text, added: false, removed: true },
    ...after.slice(first).map((l) => ({ ...l, removed: false })),
  ]
  return (
    <ol className="manifest" aria-label="Fixed manifest">
      {rows.map(({ text, added, removed }, i) => (
        <li key={i} data-added={added || undefined} data-removed={removed || undefined}>
          <span className="ln" aria-hidden="true">{added ? "+" : removed ? "−" : ""}</span>
          <span className="line">
            {(added || removed) && <span className="sr-only">{added ? "added: " : "removed: "}</span>}
            {text || " "}
          </span>
        </li>
      ))}
    </ol>
  )
}

/** Shows the broken manifest as a diagram in YAML X-ray, on sites that say where that is. */
function XrayLink({ of, solved }: { of: Case; solved: boolean }) {
  if (!xrayUrl()) return null
  return (
    <div className="case-xray">
      <Button className="btn" onClick={() => openInXray(of.title, `${of.manifest.map((l) => l.text).join("\n")}\n`)}>
        Open in YAML X-ray<span className="sr-only"> (new tab)</span>
      </Button>
      <p>{solved ? "Draws the broken manifest as a diagram." : "Draws this manifest as a diagram. It may name the mistake."}</p>
    </div>
  )
}

function Solved({ of, shown, headingRef }: { of: Case; shown: boolean; headingRef: React.RefObject<HTMLHeadingElement | null> }) {
  const lesson = lessonById(of.watch.lesson)!
  const step = lesson.steps[of.watch.step - 1]
  const next = CASES[CASES.indexOf(of) + 1]
  return (
    <section className="verdict" data-ok aria-labelledby="why-title">
      <h2 id="why-title" ref={headingRef} tabIndex={-1} className="case-h2">{shown ? "This is the line" : "That's it"}</h2>
      <p>{of.why}</p>
      <div className="verdict-actions">
        <Link className="btn primary lg" to={lessonPath(lesson.id, of.watch.step)}>
          <Icon name="play" size={12} />
          Watch it: {sentence(step.title)}
        </Link>
        {next ? (
          <Link className="btn lg" to={casePath(next.id)}>
            Next case
            <Icon name="right" size={13} />
          </Link>
        ) : (
          <Link className="btn lg" to={PRACTICE_PATH}>All cases</Link>
        )}
      </div>
      <p className="verdict-from">From the lesson {lesson.title}, step {of.watch.step}.</p>
    </section>
  )
}

export function CasePage({ of }: { of: Case }) {
  const [wrong, setWrong] = useState<number[]>([])
  const [state, setState] = useState<"open" | "solved" | "shown">("open")
  const [hint, setHint] = useState(false)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const whyRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true })
  }, [])
  // the button that was pressed is gone once the answer is out, so focus goes to the explanation
  useEffect(() => {
    if (state !== "open") whyRef.current?.focus()
  }, [state])

  const pick = (index: number) => {
    if (of.manifest[index].mark) {
      setState("solved")
      useProgress.getState().finish("cases", of.id)
    } else setWrong([...wrong.filter((i) => i !== index), index])
  }

  const last = wrong.at(-1)
  return (
    <main className="library" aria-labelledby="case-title">
      <div className="library-inner case">
        <header className="case-head">
          <p className="kicker">Case {CASES.indexOf(of) + 1} of {CASES.length} · <span className="case-kicker-symptom">{of.symptom}</span></p>
          <h1 id="case-title" ref={titleRef} tabIndex={-1} className="library-title">{of.title}</h1>
          <p className="library-lead">{of.report}</p>
        </header>
        <div className="case-cols">
          <Terminal evidence={of.evidence} />
          <section aria-labelledby="manifest-title">
            <h2 id="manifest-title" className="case-h2">{state === "open" ? of.ask : "The fixed manifest"}</h2>
            <p className="case-help">
              {state === "open" ? "One mistake, and as many tries as you like." : "Green lines are the fix."}
            </p>
            {state === "open" ? <Manifest lines={of.manifest} wrong={wrong} onPick={pick} /> : <Diff of={of} />}
            <XrayLink of={of} solved={state !== "open"} />
          </section>
          <div className="case-side">
            {state === "open" ? (
              <>
                <div role="status">
                  {last !== undefined && (
                    <div className="verdict">
                      <p className="verdict-line"><code>{of.manifest[last].text.trim()}</code></p>
                      <p>{answerFor(of, of.manifest[last]) ?? "Not this line. It's valid and does what it should."}</p>
                    </div>
                  )}
                  {hint && <div className="verdict" data-hint><p><b>Hint.</b> {of.hint}</p></div>}
                </div>
                <div className="case-help-actions">
                  {!hint && <Button className="btn" onClick={() => setHint(true)}>Give me a hint</Button>}
                  <Button className="btn" onClick={() => setState("shown")}>Show the answer</Button>
                </div>
              </>
            ) : (
              <Solved of={of} shown={state === "shown"} headingRef={whyRef} />
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
