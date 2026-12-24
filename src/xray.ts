/** Where YAML X-ray is, such as https://xray.example.com/. Without it, nothing on the site mentions it. */
export const xrayUrl = (): string | undefined => import.meta.env.VITE_XRAY_URL?.trim() || undefined

let stopWaiting = () => {}

/**
 * Opens YAML X-ray in a new tab and hands it a manifest. The YAML goes from tab to tab with postMessage,
 * so it is never in an address or a request. The new tab asks for it once it is ready: see src/handoff.ts there.
 */
export function openInXray(name: string, yaml: string) {
  const url = xrayUrl()
  if (!url) return
  stopWaiting()
  const { origin } = new URL(url)
  const tab = window.open(`${url}#from-kubelearn`, "_blank")
  if (!tab) return
  const answer = (e: MessageEvent) => {
    if (e.source !== tab || e.origin !== origin || e.data?.type !== "yaml-xray-ready") return
    tab.postMessage({ type: "yaml-xray-open", name, yaml }, origin)
    stopWaiting()
  }
  window.addEventListener("message", answer)
  stopWaiting = () => window.removeEventListener("message", answer)
}
