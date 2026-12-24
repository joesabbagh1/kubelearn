import { Button } from "@ui-sdk/react/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { logo } from "../iso/iso"
import { HOME_PATH, LIBRARY_PATH, PATHS_PATH, PRACTICE_PATH, REPO_URL } from "../route"
import { SITE } from "../meta"
import { currentCase, type Page, useApp, useLesson } from "../store"
import { Icon, type IconName } from "./Icon"
import { IsoArt } from "./IsoArt"
import { Link } from "./Link"
import { ShortcutsDialog } from "./ShortcutsDialog"

const LOGO = logo(2)

/** The site's sections, and the pages inside each. */
const SECTIONS: { name: string; path: string; icon: IconName; page: Page; inside?: Page }[] = [
  { name: "Lessons", path: LIBRARY_PATH, icon: "grid", page: "library", inside: "lesson" },
  { name: "Paths", path: PATHS_PATH, icon: "path", page: "paths" },
  { name: "Practice", path: PRACTICE_PATH, icon: "wrench", page: "practice", inside: "case" },
]

export function Header() {
  const theme = useApp((s) => s.theme)
  const setTheme = useApp((s) => s.setTheme)
  const page = useApp((s) => s.page)
  const lesson = useLesson()
  const practiceCase = useApp(currentCase)
  // inside a section only that one is left, so its name and the page's read as a path
  const within = SECTIONS.filter((s) => s.inside === page)
  const other = theme === "dark" ? "light" : "dark"

  return (
    <header className="topbar">
      <Link className="brand" to={HOME_PATH} aria-label={`${SITE}, home`} aria-current={page === "home" ? "page" : undefined}>
        <IsoArt markup={LOGO} pad={2} className="brand-mark" />
        <span className="wordmark"><span className="k">Kube</span>Learn</span>
      </Link>
      <span className="topbar-sep" aria-hidden="true">/</span>
      <nav className="crumbs" aria-label="Breadcrumb">
        {(within.length ? within : SECTIONS).map((s) => (
          <Link key={s.path} className="crumb" to={s.path} aria-current={page === s.page ? "page" : undefined}>
            <Icon name={s.icon} />
            {s.name}
          </Link>
        ))}
        {within.length > 0 && (
          <>
            <span className="topbar-sep" aria-hidden="true">/</span>
            <span className="crumb-here" aria-current="page">{page === "case" ? practiceCase.title : lesson.title}</span>
          </>
        )}
      </nav>

      <div className="tools">
        <Tooltip>
          <TooltipTrigger render={<a href={REPO_URL} target="_blank" rel="noopener noreferrer" />} className="ibtn ghost" aria-label="Source on GitHub">
            <Icon name="github" />
          </TooltipTrigger>
          <TooltipContent className="tip">Source on GitHub</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger render={<Button onClick={() => setTheme(other)} />} className="ibtn ghost" aria-label={`Switch to ${other} mode`}>
            <Icon name={theme === "dark" ? "sun" : "moon"} />
          </TooltipTrigger>
          <TooltipContent className="tip">{other === "light" ? "Light" : "Dark"} mode</TooltipContent>
        </Tooltip>
        <ShortcutsDialog />
      </div>
    </header>
  )
}
