import type { Lesson, Resource } from "../types"
import { ev, layer, sec } from "./helpers"

const API = "kube-apiserver"
const OP = "prometheus-operator"
const RELOAD = "config-reloader"
const PROM = "prometheus"
const AM = "Alertmanager"
const JOB = "serviceMonitor/default/web/0"
const S = 1000
const MIN = 60_000

const sm = (sub: string, state?: Resource["state"]): Resource => ({ kind: "servicemonitor", name: "ServiceMonitor web", sub, state })
const rule = (sub: string, state?: Resource["state"]): Resource => ({ kind: "prometheusrule", name: "PrometheusRule web", sub, state })
const config = (sub: string, state?: Resource["state"]): Resource => ({ kind: "secret", name: "Secret prometheus-k8s", sub, state })

export const prometheusScrape: Lesson = {
  id: "prometheus-scrape",
  title: "Metrics with Prometheus",
  subtitle: "ServiceMonitor, scrape, alert",
  category: "app",
  seo: {
    title: "How Prometheus scrapes Kubernetes Pods",
    description: "How Prometheus monitors Pods: a ServiceMonitor becomes config, targets come from EndpointSlices, each Pod is scraped on its own, then rate() and an alert.",
  },
  actors: ["you", "cp", "node1", "node2", "web-svc", "web-sm", "prom-config", "web-rule"],
  opens: { node1: "prom" },
  pods: { node1: ["other", "other", "v1"], node2: ["other", "v1", "v1"] },
  res: { "web-svc": { kind: "service", name: "Service web", sub: "ports http, metrics" } },
  lanes: {
    kubectl: "you",
    [API]: "API server",
    [OP]: "operator",
    [RELOAD]: "Prometheus Pod", [PROM]: "Prometheus Pod",
    web: "web Pods",
    you: "you", TSDB: "Prometheus Pod",
    [AM]: "Alertmanager",
  },
  overview: {
    body: "Your app counts its own requests: a few counters in memory, printed as text whenever someone asks for /metrics. Prometheus is the someone. Every 30 seconds it asks every one of web's Pods, keeps every number it gets with the time it got it, and lets you ask questions across all of them. In most clusters it is set up through the Prometheus Operator, so you never write its config by hand. Follow web from a ServiceMonitor to a config file, to a list of targets, to a scrape, to a stored series, to a query and an alert.",
    facts: [
      ["STACK", "Prometheus 3 · Prometheus Operator · Alertmanager · on node-1"],
      ["APP", "web · 3 Pods · /metrics on port 8081, named metrics"],
      ["HOW OFTEN", "every 30 s, each Pod on its own"],
      ["PULL, NOT PUSH", "Prometheus asks; the app only answers"],
    ],
  },
  steps: [
    {
      title: "A SERVICEMONITOR",
      subtitle: "what to scrape, as a custom resource",
      body: "web's Service already has two ports: http and one named metrics, on 8081. You add a ServiceMonitor: scrape the endpoints of Services labelled app=web, on the port called metrics, at /metrics, every 30 seconds. It is a custom resource, and the only thing that reads it is the Prometheus Operator. The operator collects every ServiceMonitor its Prometheus selects, turns each into a scrape job in Prometheus's own configuration language, gzips the result and writes it into a Secret. That Secret is the real config.",
      facts: [
        ["SELECTOR", "Services with app=web · namespace default"],
        ["ENDPOINT", "port metrics · path /metrics · interval 30s"],
        ["OPERATOR WRITES", "Secret prometheus-k8s · prometheus.yaml.gz"],
        ["JOB", JOB],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "web-svc", "web-sm", "prom-config"],
      events: [
        ev({
          id: "pm1", at: 0, src: "kubectl", dst: API, layer: "api", size: "0.6 KB", title: "APPLY A SERVICEMONITOR", path: ["you", "api"],
          says: "You apply a ServiceMonitor for web.",
          info: "kubectl apply -f servicemonitor.yaml  →  POST /apis/monitoring.coreos.com/v1/namespaces/default/servicemonitors",
          res: { "web-sm": sm("port metrics · 30s", "creating") },
          decoded: [
            sec("SERVICEMONITOR WEB", [["labels", "release: kube-prometheus-stack · how this Prometheus picks it up"], ["spec.selector.matchLabels", "app: web", true], ["spec.endpoints[0]", "port: metrics · path: /metrics · interval: 30s"]]),
            sec("POINTS AT", [["Service web", "a label selector, not a name"], ["port metrics", "8081 · a name, so the number can change"]]),
          ],
        }),
        ev({
          id: "pm2", at: 300, src: OP, dst: API, layer: "api", size: "3.4 KB", title: "THE OPERATOR WRITES CONFIG", path: ["node1", "api"],
          says: "The operator sees it, rebuilds Prometheus's config, and writes it into a Secret.",
          info: "PUT /api/v1/namespaces/monitoring/secrets/prometheus-k8s",
          res: { "web-sm": sm("port metrics · 30s"), "prom-config": config("prometheus.yaml.gz", "creating") },
          decoded: [
            sec("ONE NEW SCRAPE JOB", [["job_name", JOB, true], ["kubernetes_sd_configs", "role: endpointslice · namespaces: [default]"], ["why endpointslice", "this Prometheus sets serviceDiscoveryRole: EndpointSlice · the operator's default is still Endpoints"], ["scrape_interval", "30s"], ["relabel_configs", "keep service label app=web · keep port name metrics · …"]]),
            sec("THE SECRET", [["data", "prometheus.yaml.gz · every job from every ServiceMonitor"], ["edited by hand?", "no · the operator would overwrite it on its next pass"]]),
          ],
          note: "Without the operator you'd write this scrape job yourself in prometheus.yml. The ServiceMonitor lets the team that owns web ship its scrape settings next to its Deployment.",
        }),
      ],
    },
    {
      title: "RELOADED",
      subtitle: "a sidecar notices the new file",
      body: "Look inside node-1. The Prometheus Pod mounts that Secret as a volume, and the kubelet updates the mounted file when the Secret changes, within about a minute. Beside Prometheus runs a second container, config-reloader. It notices the file changed, unpacks it into the path Prometheus reads, and calls Prometheus's reload endpoint. Prometheus reads the new config without restarting, keeps everything it has stored, and starts the new job.",
      facts: [
        ["MOUNTED", "Secret prometheus-k8s · refreshed by the kubelet"],
        ["RELOADER", "unpacks to /etc/prometheus/config_out/prometheus.env.yaml"],
        ["THEN", "POST http://localhost:9090/-/reload"],
        ["PROMETHEUS", "no restart · new job active"],
      ],
      view: "prom",
      focus: ["pr.api", "pr.op", "pr.reload", "pr.prom"],
      events: [
        ev({
          id: "pm3", at: 45 * S, src: API, dst: RELOAD, layer: "control", size: "3.4 KB", title: "THE FILE CHANGES", path: ["pr.api", "pr.reload"],
          says: "The kubelet refreshes the mounted Secret. The reloader sees the file change.",
          info: "/etc/prometheus/config/prometheus.yaml.gz · modified",
          decoded: [sec("SECRET VOLUME", [["updated by", "node-1's kubelet, on its next sync · up to a minute"], ["the reloader", "watches the file", true], ["unpacks to", "/etc/prometheus/config_out/prometheus.env.yaml · a volume both containers share"]])],
        }),
        ev({
          id: "pm4", at: 45 * S + 50, src: RELOAD, dst: PROM, layer: "control", size: "0.1 KB", title: "RELOAD", path: ["pr.reload", "pr.prom"],
          says: "The reloader tells Prometheus to read its config again.",
          info: "POST http://localhost:9090/-/reload",
          decoded: [sec("PROMETHEUS", [["reads", "the new config · checks it before using it", true], ["a bad config", "rejected · the old one keeps running"], ["stored data", "untouched"], ["jobs", "+ " + JOB]])],
        }),
      ],
    },
    {
      title: "FINDING TARGETS",
      subtitle: "a watch on EndpointSlices",
      body: "The new job doesn't list any addresses. It says: discover them. Prometheus opens a watch on EndpointSlices in the default namespace, the same lists of ready Pod addresses kube-proxy uses. Every endpoint arrives with labels: the Service's name and labels, the port's name, the Pod's name and node. The job's relabel rules then keep only what was asked for, Services labelled app=web and the port named metrics, and turn the rest into labels on each target. Three Pods, three targets. When a Pod is replaced, the watch says so, and the target list follows within seconds.",
      facts: [
        ["WATCH", "discovery.k8s.io/v1 EndpointSlices · namespace default"],
        ["KEPT", "service app=web · port name metrics"],
        ["TARGETS", "10.244.1.12:8081 · 10.244.2.17:8081 · 10.244.2.18:8081"],
        ["LABELS", "job web · namespace · pod · service · instance"],
      ],
      view: "prom",
      focus: ["pr.prom", "pr.api"],
      events: [
        ev({
          id: "pm5", at: 46 * S, src: PROM, dst: API, layer: "api", size: "0.3 KB", title: "WATCH ENDPOINTSLICES", path: ["pr.prom", "pr.api"],
          says: "Prometheus watches the EndpointSlices in default, as its ServiceAccount.",
          info: "GET /apis/discovery.k8s.io/v1/namespaces/default/endpointslices?watch=true",
          decoded: [sec("REQUEST", [["as", "ServiceAccount monitoring/prometheus-k8s"], ["RBAC", "list, watch on endpointslices, services, pods · granted by the stack's Role"], ["kept open", "like any controller's watch", true]])],
        }),
        ev({
          id: "pm6", at: 46 * S + 40, src: API, dst: PROM, layer: "api", size: "2.2 KB", title: "THREE ENDPOINTS", path: ["pr.api", "pr.prom"],
          says: "The watch delivers web's EndpointSlice. Relabeling turns its three endpoints into three targets.",
          info: "ADDED EndpointSlice web-x7k2p · 3 endpoints · ports http 8080, metrics 8081",
          decoded: [
            sec("ONE ENDPOINT, AS DISCOVERED", [["__address__", "10.244.2.17:8081"], ["__meta_kubernetes_service_label_app", "web"], ["__meta_kubernetes_endpointslice_port_name", "metrics"], ["__meta_kubernetes_pod_name", "web-6f7c9d8b4-x2kqp"]]),
            sec("AFTER RELABELING", [["targets", "3 · one per Pod", true], ["labels", 'job="web" · namespace="default" · pod="web-…-x2kqp" · instance="10.244.2.17:8081"'], ["the __meta_ labels", "dropped"]]),
          ],
          note: "The targets are Pod addresses, not the Service's ClusterIP. Scraping through the Service would reach a random Pod each time, and the numbers from three Pods would get mixed into one.",
        }),
      ],
    },
    {
      title: "THE SCRAPE",
      subtitle: "a GET, every 30 seconds, to each Pod",
      body: "Every 30 seconds, for each target, Prometheus sends GET /metrics straight to the Pod's IP. The app's metrics library answers with plain text: one line per series, a metric name, labels in braces, and the current value. Counters only go up, like http_requests_total; a histogram is a set of counters, one per bucket of request durations. Prometheus doesn't ask what changed. It reads every value, stamps them all with the scrape's time, and adds a few of its own: up is 1 if the scrape worked, scrape_duration_seconds how long it took. The two Pods on node-2 are scraped the same way, across the Pod network.",
      facts: [
        ["REQUEST", "GET http://10.244.1.12:8081/metrics"],
        ["FORMAT", "text exposition · or protobuf, if the app offers it"],
        ["COUNTERS", "http_requests_total{method, code} · only go up"],
        ["ADDED", "up · scrape_duration_seconds · scrape_samples_scraped"],
      ],
      view: "prom",
      focus: ["pr.prom", "pr.web", "pr.tsdb"],
      events: [
        ev({
          id: "pm7", at: 60 * S, src: PROM, dst: "web", layer: "net", size: "0.3 KB", title: "GET /METRICS", path: ["pr.prom", "pr.web"],
          says: "Prometheus asks web's Pod on node-1 for its metrics, at the Pod's own address.",
          info: "GET http://10.244.1.12:8081/metrics",
          frame: [layer("IPv4", "10.244.1.30 → 10.244.1.12", 20), layer("TCP", "45120 → 8081", 20), layer("HTTP", "GET /metrics", 260)],
          decoded: [sec("REQUEST", [["to", "10.244.1.12:8081 · the Pod, not the Service", true], ["Accept", "application/openmetrics-text;version=1.0.0, text/plain;version=0.0.4, …"], ["X-Prometheus-Scrape-Timeout-Seconds", "10"]])],
        }),
        ev({
          id: "pm8", at: 60 * S + 14, src: "web", dst: PROM, layer: "net", size: "18 KB", title: "THE NUMBERS", path: ["pr.web", "pr.prom"],
          says: "The app answers with every metric it keeps, as lines of text.",
          info: "200 OK · text/plain; version=0.0.4 · 412 lines",
          decoded: [
            sec("A FEW LINES", [['http_requests_total{method="GET",code="200"}', "184237", true], ['http_requests_total{method="GET",code="500"}', "312"], ['http_request_duration_seconds_bucket{le="0.1"}', "179820"], ["process_resident_memory_bytes", "1.38e+08"]]),
            sec("WHAT THE APP DID", [["kept", "the counters, in memory, since it started"], ["for this request", "printed them · nothing more"]]),
          ],
          note: "The app never sends anything on its own. If it dies between scrapes, Prometheus only notices at the next one: up becomes 0 for that target.",
        }),
        ev({
          id: "pm9", at: 60 * S + 20, src: PROM, dst: PROM, layer: "state", size: " - ", title: "STAMPED AND APPENDED", path: ["pr.prom", "pr.tsdb"],
          says: "Prometheus stamps every value with the scrape's time and appends them to its database.",
          info: "append 415 samples @ 10:01:00.000",
          decoded: [sec("SAMPLES", [["from the app", "412 · one per line"], ["added by Prometheus", 'up=1 · scrape_duration_seconds=0.014 · scrape_samples_scraped=412', true], ["labels on each", 'job="web", instance="10.244.1.12:8081", pod=…, + the app\'s own']])],
        }),
        ev({
          id: "pm10", at: 60 * S + 900, src: PROM, dst: "web", layer: "net", size: "36 KB", title: "AND NODE-2'S TWO", path: ["pr.prom", "pr.prom"],
          says: "The two Pods on node-2 are scraped the same way, their own 30 seconds apart, across the Pod network.",
          info: "GET http://10.244.2.17:8081/metrics · GET http://10.244.2.18:8081/metrics",
          decoded: [sec("SPREAD OUT", [["each target", "its own offset inside the 30 s · not all at once", true], ["route", "node-1 → VXLAN → node-2 · like any Pod-to-Pod call"], ["three Pods", "three series for every metric · told apart by pod and instance"]])],
        }),
      ],
    },
    {
      title: "STORED, THEN ASKED",
      subtitle: "the TSDB and a rate()",
      body: "Each series is a name plus its labels, and a list of time and value pairs. The newest two hours live in memory, the head block, with every sample also written to a write-ahead log on the volume so a restart loses nothing. Every two hours the head is cut into a block on disk; blocks are merged as they age and dropped after 15 days. A raw counter isn't useful by itself: 184237 requests since the Pod started. PromQL's rate() turns it into requests per second over a window, and copes with counters that drop to zero when a Pod restarts. Summed over the three Pods, by status code, that's the error rate for the whole app.",
      facts: [
        ["HEAD", "the last 2 h, in memory · WAL on disk"],
        ["BLOCKS", "2 h each · compacted · kept 15 d"],
        ["QUERY", 'sum by (code) (rate(http_requests_total{job="web"}[5m]))'],
        ["RESETS", "a Pod restart zeroes its counter · rate() allows for it"],
      ],
      view: "prom",
      focus: ["pr.prom", "pr.tsdb"],
      events: [
        ev({
          id: "pm11", at: 60 * S + 1000, src: PROM, dst: "TSDB", layer: "state", size: "6 KB", title: "WAL AND HEAD", path: ["pr.prom", "pr.tsdb"],
          says: "The samples go into the in-memory head, and into the write-ahead log on disk.",
          info: "/prometheus/wal/00000142 · append",
          decoded: [sec("ON THE VOLUME", [["wal/", "every sample, in order · replayed after a restart", true], ["chunks_head/", "the head's full chunks"], ["01JF…/", "older two-hour blocks: index, chunks, meta.json"]])],
        }),
        ev({
          id: "pm12", at: 10 * MIN, src: "you", dst: PROM, layer: "api", size: "0.4 KB", title: "A PROMQL QUERY", path: ["pr.prom", "pr.tsdb"],
          says: "You ask for web's request rate by status code, over the last five minutes, across all three Pods.",
          info: 'GET /api/v1/query?query=sum by (code) (rate(http_requests_total{job="web"}[5m]))',
          decoded: [
            sec("HOW IT'S WORKED OUT", [["select", '3 Pods × each code = 6 series'], ["rate(…[5m])", "per series: the increase over 5 min ÷ 300 s"], ["sum by (code)", "add the 3 Pods together"]]),
            sec("ANSWER", [['code="200"', "41.8 /s"], ['code="500"', "0.4 /s · about 1%", true]]),
          ],
          note: "Grafana dashboards are this, over and over: PromQL sent to the same API, drawn as lines.",
        }),
      ],
    },
    {
      title: "AN ALERT",
      subtitle: "a rule, held for five minutes",
      body: "Back on the cluster view: you add a PrometheusRule. The operator turns it into a rule file, the reloader does its job again, and from then on Prometheus evaluates the rule every 30 seconds: the share of web's requests that end in a 5xx. A release goes out and errors jump to 12%. The first time the expression is true, the alert is pending. It must stay true for the 5 minutes the rule asks for, so a blip doesn't wake anyone. Then it fires: Prometheus sends it to Alertmanager, which groups it, sends one message to the team's channel, and keeps resending while it stays firing.",
      facts: [
        ["RULE", "WebHighErrorRate · 5xx share > 5% · for 5m"],
        ["EVALUATED", "every 30 s, by Prometheus"],
        ["STATES", "inactive → pending → firing"],
        ["DELIVERED BY", "Alertmanager · grouped, then routed"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "node2", "web-rule", "prom-config"],
      events: [
        ev({
          id: "pm13", at: 20 * MIN, src: "kubectl", dst: API, layer: "api", size: "0.7 KB", title: "APPLY A RULE", path: ["you", "api"],
          says: "You add a PrometheusRule. The operator turns it into a rule file Prometheus loads.",
          info: "POST /apis/monitoring.coreos.com/v1/namespaces/default/prometheusrules  web",
          res: { "web-rule": rule("1 alert · inactive", "creating"), "prom-config": config("+ rules ConfigMap") },
          decoded: [sec("ALERT WEBHIGHERRORRATE", [["expr", 'sum(rate(http_requests_total{job="web",code=~"5.."}[5m])) / sum(rate(http_requests_total{job="web"}[5m])) > 0.05', true], ["for", "5m"], ["labels", "severity: page"]])],
        }),
        ev({
          id: "pm14", at: 40 * MIN, src: PROM, dst: PROM, layer: "control", size: " - ", title: "PENDING", path: ["node1", "node1"],
          says: "After a bad release, the error share hits 12%. The expression is true: the alert is pending.",
          info: "WebHighErrorRate · value 0.12 · pending",
          res: { "web-rule": rule("1 alert · pending") },
          decoded: [sec("EVALUATION", [["value", "0.12 · above 0.05", true], ["state", "inactive → pending"], ["for 5m", "must still be true at every evaluation for 5 minutes"]])],
        }),
        ev({
          id: "pm15", at: 45 * MIN, src: PROM, dst: AM, layer: "net", size: "1.2 KB", title: "FIRING", path: ["node1", "node1"],
          says: "Five minutes later it's still true. The alert fires, and Prometheus sends it to Alertmanager.",
          info: "POST http://alertmanager-main.monitoring:9093/api/v2/alerts",
          res: { "web-rule": rule("1 alert · firing") },
          decoded: [
            sec("ALERT", [["labels", 'alertname="WebHighErrorRate" · severity="page" · namespace="default"'], ["startsAt", "10:45:00 · when it began firing · pending since 10:40"], ["state", "pending → firing", true]]),
            sec("ALERTMANAGER", [["groups by", "alertname, namespace"], ["waits", "group_wait 30s, for related alerts"], ["sends", "one message to #web-oncall · again every 4 h while firing"]]),
          ],
          note: "Prometheus keeps sending the alert while it fires, and Alertmanager treats each send as 'still true'. When the rule stops matching, Prometheus sends it once more as resolved.",
        }),
      ],
    },
  ],
  timing: [
    { value: "t1", label: "ServiceMonitor to a reloaded config", layer: "control", start: 0, duration: 45 * S + 50 },
    { value: "t2", label: "discovery to the first scrape", layer: "api", start: 46 * S, duration: 14 * S + 20 },
    { value: "t3", label: "one scrape", layer: "net", start: 60 * S, duration: 20 },
    { value: "t4", label: "pending, held for 5 minutes", layer: "drop", start: 40 * MIN, duration: 5 * MIN },
  ],
  timingNote: "Times from one illustrative run. The longest wait at the start is the kubelet refreshing the mounted Secret; the 30 s interval and the 5 minute for are the settings in this lesson's resources.",
  summary: {
    title: "PULLED, LABELLED, ASKED",
    body: "Prometheus pulls. The app keeps a few counters and prints them when asked; Prometheus asks every Pod on its own, at its Pod IP, every 30 seconds, and keeps every number with the time and a set of labels that say where it came from. Which Pods to ask comes from the API server, through the same EndpointSlices kube-proxy uses, filtered by relabel rules. In a cluster with the Prometheus Operator, a ServiceMonitor is how you ask for all that, and a PrometheusRule is how you ask to be woken up. Everything else, dashboards included, is PromQL over the stored series.",
    facts: [
      ["CONFIG", "ServiceMonitor → operator → Secret → reloader"],
      ["TARGETS", "EndpointSlices · each Pod on its own"],
      ["SCRAPE", "GET /metrics · every 30 s · up=1"],
      ["NEXT", "Autoscaling"],
    ],
  },
}
