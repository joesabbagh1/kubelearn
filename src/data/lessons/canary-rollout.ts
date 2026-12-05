import type { Lesson } from "../types"
import { ev, sec } from "./helpers"

const API = "kube-apiserver"
const ARGO = "argo-rollouts"
const RS = "replicaset ctrl"
const NGINX = "ingress-nginx"
const PROM = "prometheus"
const OLD = "web-6f7c9d8b4"
const NEW = "web-7b5d4c9f6"
const BAD = "web-5c8d9e7a1"
const IMAGE = "registry.example.com/shop/web"
const CANARY_ING = "web-shop-canary"
const QUERY = 'sum(rate(http_requests_total{service="web-canary",code!~"5.."}[2m])) / sum(rate(http_requests_total{service="web-canary"}[2m]))'
const S = 1000
const MIN = 60 * S

export const canaryRollout: Lesson = {
  id: "canary-rollout",
  title: "A canary release",
  subtitle: "Argo Rollouts, 20% at a time",
  category: "app",
  seo: {
    title: "Canary releases with Argo Rollouts, step by step",
    description: "How Argo Rollouts sends 20% of traffic to a new version through ingress-nginx, measures it with Prometheus, then promotes it or rolls it back.",
  },
  actors: ["you", "visitor", "lb", "cp", "node1", "node2", "web-ro", "web-at", "web-ar", "web-rs", "web-rs2", "web-rs3", "web-svc", "web-canary-svc", "shop-ing", "shop-ing-canary"],
  pods: { node1: ["other"], node2: ["other"] },
  res: {
    "web-svc": { kind: "service", name: "Service web", sub: "stable · :80" },
    "shop-ing": { kind: "ingress", name: "Ingress shop", sub: "shop.example.com → web" },
  },
  lanes: {
    "kubelet · node-1": "kubelets", "kubelet · node-2": "kubelets",
    [`${NEW}-h4vzn`]: "web Pods", [`${OLD}-p8m4z`]: "web Pods",
  },
  overview: {
    body: "A rolling update swaps every Pod for the new version and stops only if new Pods fail their readiness checks. A version can pass those checks and still be wrong for real users. A canary release sends a small share of real traffic to the new version first, measures how it does, and only then moves everyone. Argo Rollouts does this with a Rollout in place of a Deployment. It shifts traffic through ingress-nginx, checks error rates in Prometheus, and backs out by itself when the numbers are bad.",
    facts: [
      ["REPLACES", "Deployment web → Rollout web"],
      ["TRAFFIC", "ingress-nginx · a second, weighted Ingress"],
      ["STEPS", "20% → analysis → 50% → pause → 100%"],
      ["MEASURES", "Prometheus · success rate ≥ 99%"],
    ],
  },
  steps: [
    {
      title: "A ROLLOUT, NOT A DEPLOYMENT",
      subtitle: "the same Pods, a different controller",
      body: "You install the Argo Rollouts controller and replace web's Deployment with a Rollout. A Rollout has the same Pod template as a Deployment, plus a strategy that lists steps. It names two Services: web for the stable version and web-canary for the new one. It also names the Ingress that sends traffic to web. The controller makes a ReplicaSet and three Pods, as the Deployment controller would. Then it pins each Service to one ReplicaSet's Pods, and makes a second Ingress for the canary, sending it nothing yet.",
      facts: [
        ["CONTROLLER", "argo-rollouts · a Deployment in its own namespace"],
        ["ROLLOUT", "web · 3 replicas · strategy canary"],
        ["SERVICES", "web → stable · web-canary → canary"],
        ["CANARY INGRESS", `${CANARY_ING} · weight 0`],
      ],
      view: "cluster",
      focus: ["you", "api", "kcm", "node1", "node2", "web-ro", "web-at", "web-rs", "web-svc", "web-canary-svc", "shop-ing", "shop-ing-canary"],
      events: [
        ev({
          id: "ro1", at: 0, src: "kubectl", dst: API, layer: "api", size: "3.8 KB", title: "APPLY THE ROLLOUT", path: ["you", "api"],
          says: "You apply a Rollout for web, a second Service, and an AnalysisTemplate.",
          info: "POST /apis/argoproj.io/v1alpha1/namespaces/default/rollouts",
          res: {
            "web-ro": { kind: "rollout", name: "Rollout web", sub: "1.5.0 · canary", state: "creating" },
            "web-canary-svc": { kind: "service", name: "Service web-canary", sub: "canary · :80", state: "creating" },
            "web-at": { kind: "analysistemplate", name: "AnalysisTemplate success-rate", sub: "Prometheus · ≥ 99%", state: "creating" },
          },
          decoded: [
            sec("SPEC.STRATEGY.CANARY", [["stableService", "web"], ["canaryService", "web-canary"], ["trafficRouting.nginx.stableIngress", "shop", true]]),
            sec("STEPS", [["1", "setWeight: 20"], ["2", "analysis: templateName success-rate", true], ["3", "setWeight: 50"], ["4", "pause: duration 2m"], ["then", "100%, the end of the list"]]),
          ],
          note: "The Pod template is copied from the Deployment unchanged. A Rollout can also point at an existing Deployment with workloadRef, so the template stays where it was.",
        }),
        ev({
          id: "ro2", at: 200, src: API, dst: ARGO, layer: "control", size: "4.1 KB", title: "THE CONTROLLER SEES IT", path: ["api", "node1"],
          says: "The Argo Rollouts controller watches Rollouts, so it hears about web.",
          info: "WATCH ADDED Rollout web",
          decoded: [sec("FIRST RECONCILE", [["ReplicaSets for this Rollout", "none yet"], ["Pod template hash", OLD.slice(4)], ["so", "make one, at full size: there's nothing to compare it with"]])],
        }),
        ev({
          id: "ro3", at: 260, src: ARGO, dst: API, layer: "api", size: "3.2 KB", title: "A REPLICASET", path: ["node1", "api"],
          says: "It creates a ReplicaSet for the template, owned by the Rollout.",
          info: "POST /apis/apps/v1/namespaces/default/replicasets",
          res: { "web-rs": { kind: "replicaset", name: "ReplicaSet …d8b4", sub: "3 · v1.5.0", state: "creating" } },
          decoded: [sec("REPLICASET", [["name", OLD], ["ownerReferences", "Rollout web", true], ["replicas", "3"], ["label", `rollouts-pod-template-hash: ${OLD.slice(4)}`]])],
        }),
        ev({
          id: "ro4", at: 2600, src: RS, dst: API, layer: "api", size: "2.4 KB", title: "THREE PODS", path: ["kcm", "api"],
          says: "From here it's the usual machinery: the ReplicaSet controller makes the Pods.",
          info: "POST /api/v1/namespaces/default/pods ×3",
          pods: { node1: ["other", "v1"], node2: ["other", "v1", "v1"] },
          res: { "web-rs": { kind: "replicaset", name: "ReplicaSet …d8b4", sub: "3/3 · v1.5.0" } },
          decoded: [sec("NOTHING NEW", [["ReplicaSet controller", "3 Pods"], ["scheduler", "node-1 · node-2 · node-2"], ["node-1's other Pod", "argo-rollouts and ingress-nginx, drawn as one"], ["kubelets", "pull, start, ready"]])],
        }),
        ev({
          id: "ro5", at: 9000, src: ARGO, dst: API, layer: "api", size: "1.6 KB", title: "PIN THE SERVICES, ADD AN INGRESS", path: ["node1", "api"],
          says: "It adds the template hash to both Services' selectors, and creates the canary Ingress at weight 0.",
          info: `PATCH services/web · services/web-canary  ·  POST ingresses/${CANARY_ING}`,
          res: {
            "web-ro": { kind: "rollout", name: "Rollout web", sub: "1.5.0 · Healthy" },
            "shop-ing-canary": { kind: "ingress", name: `Ingress ${CANARY_ING}`, sub: "canary · weight 0", state: "creating" },
          },
          decoded: [
            sec("SERVICE SELECTORS", [["web", `app=web, rollouts-pod-template-hash=${OLD.slice(4)}`, true], ["web-canary", `app=web, rollouts-pod-template-hash=${OLD.slice(4)}`]]),
            sec(`INGRESS ${CANARY_ING.toUpperCase()}`, [["copied from", "Ingress shop · same host and paths"], ["backend", "Service web-canary"], ["nginx.ingress.kubernetes.io/canary", "\"true\"", true], ["nginx.ingress.kubernetes.io/canary-weight", "\"0\""]]),
          ],
          note: "The hash in each selector is what lets two ReplicaSets with the same app=web labels sit behind two different Services.",
        }),
      ],
    },
    {
      title: "ONE POD OF THE NEW VERSION",
      subtitle: "step 1: setWeight 20",
      body: "You set the image to 1.6.0. The Pod template changes, so the controller starts at the first step: setWeight 20. It creates a second ReplicaSet for the new template with one Pod, 20% of three rounded up, and leaves the stable ReplicaSet at three. When that Pod is ready, it points web-canary at the new template and sets the canary Ingress's weight to 20. Nothing about web itself has changed: the stable Service still selects only the old Pods.",
      facts: [
        ["COMMAND", "kubectl argo rollouts set image web web=…:1.6.0"],
        ["STABLE", "ReplicaSet …d8b4 · 3 Pods · unchanged"],
        ["CANARY", "ReplicaSet …c9f6 · 1 Pod"],
        ["WEIGHT", "20 · set on the canary Ingress"],
      ],
      view: "cluster",
      focus: ["you", "api", "kcm", "node1", "web-ro", "web-rs", "web-rs2", "web-canary-svc", "shop-ing-canary"],
      events: [
        ev({
          id: "ro6", at: 60 * S, src: "kubectl", dst: API, layer: "api", size: "0.3 KB", title: "A NEW IMAGE", path: ["you", "api"],
          says: "You set the image to 1.6.0 with the kubectl plugin. It's an ordinary patch.",
          info: `kubectl argo rollouts set image web web=${IMAGE}:1.6.0  →  PATCH rollouts/web`,
          res: { "web-ro": { kind: "rollout", name: "Rollout web", sub: "1.6.0 · step 1 of 4" } },
          decoded: [sec("PATCH", [["spec.template.spec.containers[0].image", "…/web:1.5.0 → 1.6.0", true], ["new template hash", NEW.slice(4)]])],
        }),
        ev({
          id: "ro7", at: 60 * S + 200, src: ARGO, dst: API, layer: "api", size: "3.2 KB", title: "A CANARY REPLICASET", path: ["node1", "api"],
          says: "The controller creates a ReplicaSet for the new template, sized for 20%.",
          info: "POST /apis/apps/v1/namespaces/default/replicasets",
          res: { "web-rs2": { kind: "replicaset", name: "ReplicaSet …c9f6", sub: "1 · v1.6.0", state: "creating" } },
          decoded: [
            sec("STEP 1 · SETWEIGHT 20", [["canary replicas", "ceil(3 × 20%) = 1", true], ["stable replicas", "3 · traffic routing means it isn't scaled down"]]),
            sec("REPLICASET", [["name", NEW], ["ownerReferences", "Rollout web"]]),
          ],
        }),
        ev({
          id: "ro8", at: 61 * S, src: RS, dst: API, layer: "api", size: "2.4 KB", title: "THE CANARY POD", path: ["kcm", "api"],
          says: "The ReplicaSet controller creates the canary Pod. It lands on node-1.",
          info: "POST /api/v1/namespaces/default/pods",
          pods: { node1: ["other", "v1", "starting"] },
          decoded: [sec("POD", [["name", `${NEW}-h4vzn`], ["image", "…/web:1.6.0"], ["node", "node-1"]])],
        }),
        ev({
          id: "ro9", at: 72 * S, src: "kubelet · node-1", dst: API, layer: "node", size: "0.8 KB", title: "READY", path: ["node1", "api"],
          says: "The canary Pod passes its readiness probe.",
          info: `PATCH pods/${NEW}-h4vzn/status · Ready=True`,
          pods: { node1: ["other", "v1", "v2"] },
          res: { "web-rs2": { kind: "replicaset", name: "ReplicaSet …c9f6", sub: "1/1 · v1.6.0" } },
          decoded: [sec("READINESS", [["probe", "GET /healthz → 200"], ["Ready", "True", true], ["that's all a rolling update would check", "the canary is about to be checked against real traffic"]])],
        }),
        ev({
          id: "ro10", at: 72 * S + 300, src: ARGO, dst: API, layer: "api", size: "0.6 KB", title: "POINT THE CANARY SERVICE", path: ["node1", "api"],
          says: "web-canary now selects only the new Pod.",
          info: "PATCH services/web-canary",
          res: { "web-canary-svc": { kind: "service", name: "Service web-canary", sub: "→ …c9f6 · 1 Pod" } },
          decoded: [sec("SELECTOR", [["rollouts-pod-template-hash", `${OLD.slice(4)} → ${NEW.slice(4)}`, true], ["endpoints", "10.244.1.14"]])],
        }),
        ev({
          id: "ro11", at: 72 * S + 400, src: ARGO, dst: API, layer: "api", size: "0.5 KB", title: "WEIGHT 20", path: ["node1", "api"],
          says: "It sets the canary Ingress's weight to 20.",
          info: `PATCH ingresses/${CANARY_ING}`,
          res: { "shop-ing-canary": { kind: "ingress", name: `Ingress ${CANARY_ING}`, sub: "canary · weight 20" } },
          decoded: [sec("ANNOTATION", [["nginx.ingress.kubernetes.io/canary-weight", "\"0\" → \"20\"", true], ["read by", "ingress-nginx, through its watch on Ingresses"]])],
          note: "The weight goes up only after the canary Pod is ready. Sending traffic first would send 20% of users to a Pod that can't answer yet.",
        }),
      ],
    },
    {
      title: "ONE REQUEST IN FIVE",
      subtitle: "ingress-nginx splits the traffic",
      body: "Visitors don't know any of this happened. Their requests reach ingress-nginx as before. It reads both Ingresses for shop.example.com: the main one, and the canary one with weight 20. For each request it draws a number from 0 to 99. Below 20, the request goes to the canary's upstream, the Pods behind web-canary. Otherwise it goes to the stable Pods. The split is per request, so one person can see both versions within a minute. A header can force the canary for testers.",
      facts: [
        ["SPLIT", "per request · weighted random"],
        ["CANARY", "≈ 20% · the Pod behind web-canary"],
        ["STABLE", "≈ 80% · the Pods behind web"],
        ["FOR TESTERS", "canary-by-header · always the canary"],
      ],
      view: "cluster",
      focus: ["visitor", "lb", "node1", "node2", "shop-ing", "shop-ing-canary", "web-svc", "web-canary-svc"],
      events: [
        ev({
          id: "ro12", at: 120 * S, src: "visitor", dst: NGINX, layer: "net", size: "0.4 KB", title: "A VISITOR'S REQUEST", path: ["visitor", "node1"],
          says: "A visitor loads the shop. The request reaches ingress-nginx on node-1.",
          info: "GET / · Host: shop.example.com",
          decoded: [sec("INGRESS-NGINX", [["host", "shop.example.com"], ["rules", "Ingress shop, plus its canary"], ["canary weight", "20 of 100"]])],
        }),
        ev({
          id: "ro13", at: 120 * S + 1, src: NGINX, dst: NGINX, layer: "net", size: " - ", title: "DRAW A NUMBER", path: ["node1", "node1"],
          says: "ingress-nginx draws 13. That's under 20, so this one goes to the canary.",
          info: "canary-weight 20 · draw 13 → canary upstream",
          decoded: [sec("THIS REQUEST", [["draw", "13 · below 20", true], ["upstream", "default-web-canary-80"], ["Pod", `${NEW}-h4vzn · 10.244.1.14:8080`]])],
        }),
        ev({
          id: "ro14", at: 120 * S + 9, src: NGINX, dst: `${NEW}-h4vzn`, layer: "net", size: "0.5 KB", title: "TO THE CANARY", path: ["node1", "node1"],
          says: "The request is proxied straight to the canary Pod, on the same node.",
          info: "GET / → 10.244.1.14:8080 · 200 OK · v1.6.0",
          decoded: [sec("RESPONSE", [["status", "200"], ["served by", "1.6.0", true]])],
        }),
        ev({
          id: "ro15", at: 121 * S, src: NGINX, dst: `${OLD}-p8m4z`, layer: "net", size: "0.5 KB", title: "THE NEXT ONE, TO STABLE", path: ["node1", "node2"],
          says: "The visitor's next request draws 64, and goes to a stable Pod on node-2.",
          info: "canary-weight 20 · draw 64 → stable upstream · 10.244.2.17:8080",
          decoded: [
            sec("THIS REQUEST", [["draw", "64 · not below 20"], ["upstream", "default-web-80 · the 3 stable Pods"], ["served by", "1.5.0", true]]),
            sec("OVER A MINUTE", [["requests", "1,000"], ["to the canary", "≈ 200"], ["to stable", "≈ 800"]]),
          ],
          note: "Without traffic routing, Argo Rollouts can only approximate a weight with Pod counts: one new Pod among four old ones gets about 20%. A weighted Ingress keeps the share exact however many Pods there are.",
        }),
      ],
    },
    {
      title: "MEASURED",
      subtitle: "step 2: analysis",
      body: "The second step is an analysis. The controller creates an AnalysisRun from the AnalysisTemplate, and it queries Prometheus every minute for the share of the canary's requests that didn't fail. Three measurements of at least 99% pass the run, and a single failure would abort it. All three come back near 99.8%, so the run succeeds and the controller goes on to step 3. The canary ReplicaSet grows to two Pods, and the Ingress's weight goes to 50.",
      facts: [
        ["ANALYSISRUN", "from template success-rate"],
        ["QUERY", "Prometheus · every 1 m · 3 times"],
        ["PASS", "result ≥ 0.99 · failureLimit 0"],
        ["THEN", "setWeight 50 · 2 canary Pods"],
      ],
      view: "cluster",
      focus: ["api", "node1", "node2", "web-ro", "web-at", "web-ar", "web-rs2", "shop-ing-canary"],
      events: [
        ev({
          id: "ro16", at: 130 * S, src: ARGO, dst: API, layer: "api", size: "1.9 KB", title: "AN ANALYSISRUN", path: ["node1", "api"],
          says: "The controller reaches step 2 and creates an AnalysisRun from the template.",
          info: "POST /apis/argoproj.io/v1alpha1/namespaces/default/analysisruns",
          res: {
            "web-ar": { kind: "analysisrun", name: "AnalysisRun web-…-2", sub: "Running · 0/3", state: "creating" },
            "web-ro": { kind: "rollout", name: "Rollout web", sub: "1.6.0 · step 2 of 4" },
          },
          decoded: [
            sec("METRIC SUCCESS-RATE", [["provider", "prometheus · http://prometheus-k8s.monitoring:9090"], ["query", QUERY], ["interval · count", "1m · 3"], ["successCondition", "result[0] >= 0.99", true], ["failureLimit", "0"]]),
          ],
        }),
        ev({
          id: "ro17", at: 131 * S, src: ARGO, dst: PROM, layer: "net", size: "0.6 KB", title: "ASK PROMETHEUS", path: ["node1", "node1"],
          says: "The controller sends the query to Prometheus. The canary is answering 99.8% of its requests without an error.",
          info: "GET /api/v1/query?query=sum(rate(…web-canary…)) → 0.998",
          decoded: [sec("MEASUREMENT 1", [["value", "0.998", true], ["≥ 0.99", "Successful"], ["based on", "the last 2 minutes of the canary's requests"]])],
          note: "Prometheus is only as good as its traffic. At 20% of a quiet hour, a few requests decide the result. Ask for a minimum count, or run the step longer.",
        }),
        ev({
          id: "ro18", at: 251 * S, src: ARGO, dst: API, layer: "api", size: "1.2 KB", title: "THREE OF THREE", path: ["node1", "api"],
          says: "Two more measurements, a minute apart, also pass. The AnalysisRun succeeds.",
          info: "PATCH analysisruns/web-…-2/status · phase Successful",
          res: { "web-ar": { kind: "analysisrun", name: "AnalysisRun web-…-2", sub: "Successful · 3/3" } },
          decoded: [sec("MEASUREMENTS", [["1", "0.998"], ["2", "0.997"], ["3", "0.998"], ["phase", "Successful", true]])],
        }),
        ev({
          id: "ro19", at: 252 * S, src: ARGO, dst: API, layer: "api", size: "0.9 KB", title: "STEP 3: 50%", path: ["node1", "api"],
          says: "The controller scales the canary to two Pods, and raises the weight to 50 once both are ready.",
          info: `PATCH replicasets/${NEW} · replicas 2  ·  PATCH ingresses/${CANARY_ING} · canary-weight "50"`,
          pods: { node2: ["other", "v1", "v1", "v2"] },
          res: {
            "web-rs2": { kind: "replicaset", name: "ReplicaSet …c9f6", sub: "2/2 · v1.6.0" },
            "shop-ing-canary": { kind: "ingress", name: `Ingress ${CANARY_ING}`, sub: "canary · weight 50" },
            "web-ro": { kind: "rollout", name: "Rollout web", sub: "1.6.0 · step 4 of 4 · paused" },
          },
          decoded: [sec("STEP 3 · SETWEIGHT 50", [["canary replicas", "ceil(3 × 50%) = 2", true], ["weight", "20 → 50"], ["step 4", "pause for 2 minutes"]])],
        }),
      ],
    },
    {
      title: "PROMOTED",
      subtitle: "the canary becomes the stable version",
      body: "After the two-minute pause the steps are done, which means 100%. The controller scales the new ReplicaSet to three Pods. Once they're ready, it moves the stable Service web onto the new template and sets the canary weight back to 0, so all traffic goes through web again, to 1.6.0. The old ReplicaSet is kept running for 30 more seconds, so ingress-nginx has time to pick up the change before its Pods go. Then it's scaled to zero. The Rollout is Healthy, and 1.6.0 is now stable.",
      facts: [
        ["STABLE SERVICE", `web → …${NEW.slice(-4)}`],
        ["CANARY WEIGHT", "back to 0"],
        ["OLD REPLICASET", "scaled to 0 after 30 s · kept for rollback"],
        ["ROLLOUT", "Healthy · 1.6.0"],
      ],
      view: "cluster",
      focus: ["api", "kcm", "node1", "node2", "web-ro", "web-rs", "web-rs2", "web-svc", "shop-ing-canary"],
      events: [
        ev({
          id: "ro20", at: 372 * S, src: ARGO, dst: API, layer: "api", size: "0.4 KB", title: "FULL SIZE", path: ["node1", "api"],
          says: "The pause is over and no steps are left. The canary ReplicaSet grows to three; the new Pod lands on node-1.",
          info: `PATCH replicasets/${NEW} · replicas 3`,
          pods: { node1: ["other", "v1", "v2", "v2"] },
          res: { "web-rs2": { kind: "replicaset", name: "ReplicaSet …c9f6", sub: "3/3 · v1.6.0" } },
          decoded: [sec("END OF STEPS", [["means", "setWeight 100"], ["canary replicas", "3", true], ["stable replicas", "still 3, still serving 50%"]])],
        }),
        ev({
          id: "ro21", at: 384 * S, src: ARGO, dst: API, layer: "api", size: "0.9 KB", title: "SWITCH THE STABLE SERVICE", path: ["node1", "api"],
          says: "The new Pods are ready. The stable Service moves to them, and the canary weight drops to 0.",
          info: `PATCH services/web  ·  PATCH ingresses/${CANARY_ING} · canary-weight "0"`,
          res: {
            "web-svc": { kind: "service", name: "Service web", sub: "stable → …c9f6 · v1.6.0" },
            "web-canary-svc": { kind: "service", name: "Service web-canary", sub: "→ …c9f6 · same as stable" },
            "shop-ing-canary": { kind: "ingress", name: `Ingress ${CANARY_ING}`, sub: "canary · weight 0" },
            "web-ro": { kind: "rollout", name: "Rollout web", sub: "1.6.0 · Healthy" },
          },
          decoded: [
            sec("SERVICE WEB", [["rollouts-pod-template-hash", `${OLD.slice(4)} → ${NEW.slice(4)}`, true]]),
            sec("ROLLOUT STATUS", [["stableRS", NEW.slice(4), true], ["phase", "Healthy"]]),
          ],
        }),
        ev({
          id: "ro22", at: 414 * S, src: ARGO, dst: API, layer: "api", size: "0.4 KB", title: "THE OLD PODS GO", path: ["node1", "api"],
          says: "30 seconds later the old ReplicaSet is scaled to zero.",
          info: `PATCH replicasets/${OLD} · replicas 0`,
          pods: { node1: ["other", "terminating", "v2", "v2"], node2: ["other", "terminating", "terminating", "v2"] },
          res: { "web-rs": { kind: "replicaset", name: "ReplicaSet …d8b4", sub: "0 · v1.5.0" } },
          decoded: [sec("SCALE DOWN", [["scaleDownDelaySeconds", "30 · the default with traffic routing", true], ["why wait", "ingress-nginx may still be sending to these Pods for a moment"], ["the ReplicaSet", "kept at 0, for rollback"]])],
        }),
        ev({
          id: "ro23", at: 444 * S, src: "kubelet · node-2", dst: API, layer: "node", size: "0.3 KB", title: "1.6.0 EVERYWHERE", path: ["node2", "api"],
          says: "The old Pods have exited. Three Pods of 1.6.0 serve everything.",
          info: "DELETE pods ×3 · grace period done",
          pods: { node1: ["other", "v2", "v2"], node2: ["other", "v2"] },
          decoded: [sec("NOW", [["stable", "1.6.0 · 3 Pods"], ["canary", "none · weight 0"], ["time from set image", "about 6 minutes, mostly waiting on purpose"]])],
        }),
      ],
    },
    {
      title: "A BAD VERSION, BACKED OUT",
      subtitle: "the analysis says no",
      body: "Release 1.7.0 goes out the same way: one Pod, 20% of traffic. This version fails about one request in eleven, though its readiness probe is fine. The first measurement comes back at 91%. With a failure limit of 0, one bad measurement fails the AnalysisRun, and the controller aborts the Rollout. The canary weight drops to 0, the new Pod is removed, and the Rollout is marked Degraded. Stable 1.6.0 never stopped serving. Only 20% of requests over about a minute saw the bug.",
      facts: [
        ["MEASURED", "0.91 · below 0.99"],
        ["ANALYSISRUN", "Failed · 1 > failureLimit 0"],
        ["ROLLOUT", "aborted · Degraded"],
        ["USERS AFFECTED", "≈ 20%, for about a minute"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "web-ro", "web-ar", "web-rs2", "web-rs3", "shop-ing-canary"],
      events: [
        ev({
          id: "ro24", at: 30 * MIN, src: "kubectl", dst: API, layer: "api", size: "0.3 KB", title: "RELEASE 1.7.0", path: ["you", "api"],
          says: "You set the image to 1.7.0.",
          info: `kubectl argo rollouts set image web web=${IMAGE}:1.7.0`,
          res: { "web-ro": { kind: "rollout", name: "Rollout web", sub: "1.7.0 · step 1 of 4" } },
          decoded: [sec("PATCH", [["image", "…/web:1.6.0 → 1.7.0", true], ["new template hash", BAD.slice(4)]])],
        }),
        ev({
          id: "ro25", at: 30 * MIN + 200, src: ARGO, dst: API, layer: "api", size: "3.2 KB", title: "A CANARY AT 20%", path: ["node1", "api"],
          says: "Same as before: one new Pod, and once it's ready, weight 20.",
          info: `POST replicasets ${BAD}  ·  PATCH ingresses/${CANARY_ING} · canary-weight "20"`,
          pods: { node1: ["other", "v2", "v2", "starting"] },
          res: {
            "web-rs3": { kind: "replicaset", name: "ReplicaSet …e7a1", sub: "1 · v1.7.0", state: "creating" },
            "web-canary-svc": { kind: "service", name: "Service web-canary", sub: "→ …e7a1 · 1 Pod" },
            "shop-ing-canary": { kind: "ingress", name: `Ingress ${CANARY_ING}`, sub: "canary · weight 20" },
          },
          decoded: [sec("CANARY", [["ReplicaSet", BAD], ["readiness", "passes · /healthz doesn't touch the bug", true], ["weight", "20"]])],
        }),
        ev({
          id: "ro26", at: 30 * MIN + 80 * S, src: ARGO, dst: PROM, layer: "drop", size: "0.6 KB", title: "91%", path: ["node1", "node1"],
          says: "The AnalysisRun's first measurement: only 91% of the canary's requests succeed.",
          info: "GET /api/v1/query?query=sum(rate(…web-canary…)) → 0.912",
          res: { "web-ar": { kind: "analysisrun", name: "AnalysisRun web-…-3", sub: "Failed · 0/1" } },
          decoded: [sec("MEASUREMENT 1", [["value", "0.912", true], ["successCondition", "result[0] >= 0.99 → false"], ["failed", "1 · failureLimit 0", true], ["phase", "Failed"]])],
        }),
        ev({
          id: "ro27", at: 30 * MIN + 81 * S, src: ARGO, dst: API, layer: "drop", size: "1.1 KB", title: "ABORT", path: ["node1", "api"],
          says: "The controller aborts: canary weight to 0, then the canary Pod goes.",
          info: `PATCH ingresses/${CANARY_ING} · canary-weight "0"  ·  PATCH replicasets/${BAD} · replicas 0`,
          pods: { node1: ["other", "v2", "v2", "terminating"] },
          res: {
            "shop-ing-canary": { kind: "ingress", name: `Ingress ${CANARY_ING}`, sub: "canary · weight 0" },
            "web-rs3": { kind: "replicaset", name: "ReplicaSet …e7a1", sub: "0 · v1.7.0" },
            "web-canary-svc": { kind: "service", name: "Service web-canary", sub: "→ …c9f6 · back to stable" },
            "web-ro": { kind: "rollout", name: "Rollout web", sub: "1.7.0 · Degraded" },
          },
          decoded: [
            sec("ROLLOUT STATUS", [["abort", "true", true], ["phase", "Degraded"], ["message", "RolloutAborted: Metric \"success-rate\" assessed Failed due to failed (1) > failureLimit (0)"]]),
            sec("ORDER", [["first", "weight 0 · no new requests to 1.7.0"], ["then", "the canary Pods, after abortScaleDownDelaySeconds, 30 s"]]),
          ],
        }),
        ev({
          id: "ro28", at: 30 * MIN + 140 * S, src: "kubectl", dst: API, layer: "api", size: "0.3 KB", title: "BACK TO 1.6.0", path: ["you", "api"],
          says: "You set the image back to 1.6.0. That's the stable template, so nothing needs to roll out.",
          info: `kubectl argo rollouts undo web  →  PATCH rollouts/web · image …:1.6.0`,
          pods: { node1: ["other", "v2", "v2"] },
          res: { "web-ro": { kind: "rollout", name: "Rollout web", sub: "1.6.0 · Healthy" } },
          decoded: [sec("WHY THIS STEP", [["after an abort", "spec still says 1.7.0 · the Rollout stays Degraded"], ["set it to the stable template", "Healthy at once, no new Pods", true], ["or", "fix the bug and release 1.7.1 the same way"]])],
          note: "An abort protects users, but it doesn't change what you asked for. Until the spec changes, a retry would release 1.7.0 again.",
        }),
      ],
    },
  ],
  timingNote: "The times show order and scale. The pauses and the analysis interval are set in the Rollout and the AnalysisTemplate.",
  timing: [
    { value: "t1", label: "Rollout applied, Pods ready", layer: "api", start: 0, duration: 9000 },
    { value: "t2", label: "canary Pod, weight 20", layer: "control", start: 60 * S, duration: 12400 },
    { value: "t3", label: "analysis: 3 measurements", layer: "net", start: 130 * S, duration: 122 * S },
    { value: "t4", label: "weight 50, pause 2 m", layer: "control", start: 252 * S, duration: 120 * S },
    { value: "t5", label: "promoted, old Pods gone", layer: "api", start: 372 * S, duration: 72 * S },
    { value: "t6", label: "1.7.0 measured and aborted", layer: "drop", start: 30 * MIN, duration: 81 * S },
  ],
  summary: {
    title: "SHOWN TO A FEW FIRST",
    body: "A Rollout runs two ReplicaSets side by side and moves traffic between them on a schedule you write down: set a weight, measure, set a bigger one, wait. The traffic itself is moved by something else, here ingress-nginx and a second Ingress with a weight on it. The decision is made by numbers from Prometheus rather than by someone watching a dashboard. A version that fails its measurements never reaches more than the first slice of users, and stable keeps serving the whole time.",
    facts: [
      ["TWO SERVICES", "stable and canary, pinned by template hash"],
      ["WEIGHT", "a canary Ingress for ingress-nginx"],
      ["GATE", "an AnalysisRun against Prometheus"],
      ["NEXT", "Deploy from Git with Argo CD"],
    ],
  },
}
