import type { Lesson, Resource } from "../types"
import { ev, sec } from "./helpers"

const API = "kube-apiserver"
const KCM = "kube-controller-manager"
const REG = "registry.example.com"
const CHART = `oci://${REG}/charts/web`
const K2 = "kubelet · node-2"
const MIN = 60_000

const release = (v: number, sub: string, state?: Resource["state"]): Resource => ({ kind: "secret", name: `sh.helm.release.v1.web.v${v}`, sub, state })
const dep = (sub: string, state?: Resource["state"]): Resource => ({ kind: "deployment", name: "Deployment web", sub, state })
const rs = (sub: string, state?: Resource["state"]): Resource => ({ kind: "replicaset", name: "ReplicaSet …d8b4", sub, state })
const rs2 = (sub: string, state?: Resource["state"]): Resource => ({ kind: "replicaset", name: "ReplicaSet …c9f6", sub, state })
const svc = (sub: string, state?: Resource["state"]): Resource => ({ kind: "service", name: "Service web", sub, state })
const cm = (sub: string, state?: Resource["state"]): Resource => ({ kind: "configmap", name: "ConfigMap web-config", sub, state })
const job = (sub: string, state?: Resource["state"]): Resource => ({ kind: "job", name: "Job web-migrate", sub, state })

export const helmInstall: Lesson = {
  id: "helm-install",
  title: "Installing a Helm chart",
  subtitle: "Render, apply, record",
  category: "app",
  seo: {
    title: "How Helm install, upgrade and rollback work",
    description: "What helm install really does: fetch a chart, render it on your laptop, apply it, keep a release Secret, then upgrade with a hook and roll back.",
  },
  actors: ["you", "cp", "node1", "node2", "charts", "helm-release", "app-cm", "web-svc", "web-deploy", "web-rs", "web-rs2", "backup-job"],
  pods: { node1: ["other"], node2: ["other"] },
  lanes: {
    helm: "you", kubectl: "you",
    [REG]: "chart registry",
    [API]: "API server", etcd: "API server",
    [KCM]: "controllers",
    "kubelet · node-1": "nodes", [K2]: "nodes",
  },
  overview: {
    body: "Deploy an app ended with kubectl apply and one file. Real apps come as a dozen files with the same names and labels repeated in each, and a few values that change per environment. Helm packages them as a chart: templates plus default values. There is no Helm inside the cluster. The helm command on your laptop fetches the chart, fills in the templates, sends ordinary API requests, and leaves behind one Secret per revision so it can remember what it did. Follow an install of the web chart, a look inside that Secret, an upgrade that runs a database migration first, and a rollback.",
    facts: [
      ["HELM", "4 · a program on your laptop, nothing in the cluster"],
      ["CHART", `${CHART} · version 1.4.0`],
      ["RELEASE", "web · namespace default"],
      ["REMEMBERED IN", "Secrets sh.helm.release.v1.web.v<revision>"],
    ],
  },
  steps: [
    {
      title: "THE CHART",
      subtitle: "a tarball in an OCI registry",
      body: "You run helm install web oci://registry.example.com/charts/web --version 1.4.0 -f values-prod.yaml. The first thing Helm does doesn't touch the cluster at all. It fetches the chart from a registry, the same kind of registry that holds container images, speaking the same OCI protocol: first a manifest, then the one layer that matters, a tar.gz of the chart. Inside: Chart.yaml with the chart's name and version, values.yaml with the defaults, and a templates folder of YAML with placeholders in it.",
      facts: [
        ["COMMAND", `helm install web ${CHART} --version 1.4.0 -f values-prod.yaml`],
        ["FETCHED", "manifest, then one layer · application/vnd.cncf.helm.chart.content.v1.tar+gzip"],
        ["CHART", "Chart.yaml · values.yaml · templates/ · 7 files"],
        ["THE CLUSTER", "not contacted yet"],
      ],
      view: "cluster",
      focus: ["you", "charts"],
      events: [
        ev({
          id: "hm1", at: 0, src: "helm", dst: REG, layer: "net", size: "0.4 KB", title: "THE CHART'S MANIFEST", path: ["you", "charts"],
          says: "helm asks the registry for version 1.4.0 of the web chart.",
          info: `GET https://${REG}/v2/charts/web/manifests/1.4.0`,
          decoded: [
            sec("REQUEST", [["Accept", "application/vnd.oci.image.manifest.v1+json"], ["tag", "1.4.0 · the chart's version", true]]),
            sec("MANIFEST", [["config.mediaType", "application/vnd.cncf.helm.config.v1+json · Chart.yaml as JSON"], ["layers[0].mediaType", "application/vnd.cncf.helm.chart.content.v1.tar+gzip"], ["layers[0].digest", "sha256:7d1e9a… · 6.2 KB"]]),
          ],
        }),
        ev({
          id: "hm2", at: 300, src: REG, dst: "helm", layer: "net", size: "6.2 KB", title: "THE TARBALL", path: ["charts", "you"],
          says: "It downloads the chart: one small tar.gz of templates and default values.",
          info: `GET https://${REG}/v2/charts/web/blobs/sha256:7d1e9a…`,
          decoded: [
            sec("WEB-1.4.0.TGZ", [["Chart.yaml", "name web · version 1.4.0 · appVersion 1.8.2"], ["values.yaml", "replicaCount 3 · image.tag \"\" · migrate.enabled true"], ["templates/", "deployment.yaml · service.yaml · configmap.yaml · migrate-job.yaml · _helpers.tpl"]]),
            sec("CHECKED", [["digest", "sha256 of the bytes = the manifest's · nothing changed in transit", true]]),
          ],
        }),
      ],
    },
    {
      title: "RENDERED ON YOUR LAPTOP",
      subtitle: "templates plus values make YAML",
      body: "Now Helm asks the cluster two questions: which Kubernetes version it is and which API groups it serves, because templates can depend on that. Then it renders, locally. Values are layered: the chart's values.yaml first, then values-prod.yaml, then any --set on the command line, each overriding the one before. Every template runs through Go's template engine with those values, and out comes plain YAML: a ConfigMap, a Service and a Deployment, each stamped with labels saying Helm manages it and annotations naming the release. Before writing anything, Helm checks that none of these objects already exists, since it won't take over an object another tool made.",
      facts: [
        ["ASKS THE CLUSTER", "GET /version · the API groups it serves"],
        ["VALUES", "values.yaml < values-prod.yaml < --set"],
        ["OUT", "ConfigMap · Service · Deployment · and a hook Job, kept aside"],
        ["STAMPED", "app.kubernetes.io/managed-by: Helm · meta.helm.sh/release-name: web"],
      ],
      view: "cluster",
      focus: ["you", "api"],
      events: [
        ev({
          id: "hm3", at: 400, src: "helm", dst: API, layer: "api", size: "24 KB", title: "WHAT IS THIS CLUSTER?", path: ["you", "api"],
          says: "helm asks the API server for its version and the API groups it serves.",
          info: "GET /version · GET /api · GET /apis",
          decoded: [sec("CAPABILITIES", [["KubeVersion", "v1.35.0"], ["APIVersions", "apps/v1, batch/v1, networking.k8s.io/v1, … · 61 group-versions"], ["used by", "templates that check .Capabilities, and the chart's kubeVersion constraint: >=1.30"]])],
        }),
        ev({
          id: "hm4", at: 600, src: "helm", dst: "helm", layer: "control", size: " - ", title: "RENDER", path: ["you", "you"],
          says: "helm fills in the templates with the layered values. The result is plain Kubernetes YAML.",
          info: "templates/*.yaml × values  →  4 manifests",
          decoded: [
            sec("VALUES, LAYERED", [["values.yaml", "replicaCount: 3 · image.tag: \"\" (means appVersion)"], ["values-prod.yaml", "resources.requests.cpu: 250m · ingress.enabled: false"], ["result .Values.image.tag", "\"\" → appVersion 1.8.2", true]]),
            sec("ONE LINE OF DEPLOYMENT.YAML", [["template", "image: \"{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}\""], ["rendered", "image: \"registry.example.com/shop/web:1.8.2\"", true]]),
            sec("RENDERED", [["ConfigMap web-config · Service web · Deployment web", "applied now"], ["Job web-migrate", "a hook · helm.sh/hook: pre-upgrade · held back"]]),
          ],
          note: "helm template runs exactly this step and prints the result. It's the quickest way to see what a chart will do, and what Argo CD sees when it renders the same chart.",
        }),
        ev({
          id: "hm5", at: 650, src: "helm", dst: API, layer: "api", size: "0.6 KB", title: "ANYONE ELSE'S?", path: ["you", "api"],
          says: "It checks that none of the objects already exists. They don't.",
          info: "GET configmaps/web-config · services/web · deployments/web  →  404 · 404 · 404",
          decoded: [sec("OWNERSHIP CHECK", [["all three", "404 Not Found · free to create", true], ["had one existed without Helm's labels", 'Error: … exists and cannot be imported into the current release: invalid ownership metadata'], ["to adopt it", "add the managed-by label and the release annotations yourself"]])],
        }),
      ],
    },
    {
      title: "APPLIED, AND RECORDED",
      subtitle: "a pending record, the objects, a deployed record",
      body: "Helm writes before it applies: first a Secret recording revision 1 of release web, marked pending-install. Then the objects, in a fixed order by kind so that what others depend on exists first: ConfigMaps before the Services, Services before the Deployment. Helm 4 sends each with server-side apply, so the API server keeps track of which fields Helm set. From here the cluster takes over as it always does: the Deployment controller makes a ReplicaSet, the ReplicaSet makes three Pods. You passed --wait, so Helm watches the objects until they report ready, and only then rewrites the record as deployed.",
      facts: [
        ["RECORD FIRST", "Secret sh.helm.release.v1.web.v1 · pending-install"],
        ["ORDER", "ConfigMap → Service → Deployment"],
        ["HOW", "server-side apply · field manager helm"],
        ["--WAIT", "until every object is ready · then deployed"],
      ],
      view: "cluster",
      focus: ["you", "api", "kcm", "node1", "node2", "helm-release", "app-cm", "web-svc", "web-deploy", "web-rs"],
      events: [
        ev({
          id: "hm6", at: 700, src: "helm", dst: API, layer: "api", size: "9.8 KB", title: "A RECORD, PENDING", path: ["you", "api"],
          says: "helm writes the release record for revision 1, marked pending-install.",
          info: "POST /api/v1/namespaces/default/secrets  sh.helm.release.v1.web.v1",
          res: { "helm-release": release(1, "pending-install", "creating") },
          decoded: [sec("SECRET", [["type", "helm.sh/release.v1"], ["labels", "owner=helm · name=web · version=1 · status=pending-install", true], ["data.release", "the whole release, gzipped · 9.4 KB"]])],
          note: "Writing the record first means a helm that crashes halfway leaves a trace: a release stuck in pending-install, which the next helm command refuses to step over until you deal with it.",
        }),
        ev({
          id: "hm7", at: 750, src: "helm", dst: API, layer: "api", size: "4.6 KB", title: "SERVER-SIDE APPLY", path: ["you", "api"],
          says: "helm applies the ConfigMap, the Service and the Deployment, in that order.",
          info: "PATCH …/configmaps/web-config · …/services/web · …/deployments/web  Content-Type: application/apply-patch+yaml  ?fieldManager=helm",
          res: { "app-cm": cm("rev 1", "creating"), "web-svc": svc("10.96.120.15:80", "creating"), "web-deploy": dep("replicas 3", "creating") },
          decoded: [
            sec("EACH OBJECT", [["labels", "app.kubernetes.io/managed-by: Helm · helm.sh/chart: web-1.4.0"], ["annotations", "meta.helm.sh/release-name: web · meta.helm.sh/release-namespace: default", true], ["managedFields", "manager helm · operation Apply"]]),
            sec("WHY THE ORDER", [["Namespace … ServiceAccount … ConfigMap", "early: others refer to them"], ["Service · Deployment", "later"], ["Ingress", "near the end"]]),
          ],
          note: "Helm 3 sent these as client-side three-way merges. Helm 4 uses server-side apply for new releases, so if someone else later sets a field Helm owns, the API server reports a conflict instead of one side silently winning.",
        }),
        ev({
          id: "hm8", at: 900, src: KCM, dst: API, layer: "control", size: "2.3 KB", title: "THE USUAL MACHINERY", path: ["kcm", "api"],
          says: "From here it's an ordinary Deployment: a ReplicaSet, three Pods, the scheduler, the kubelets.",
          info: "POST replicasets · POST pods ×3",
          res: { "web-deploy": dep("replicas 3"), "web-rs": rs("3 Pods", "creating"), "app-cm": cm("rev 1"), "web-svc": svc("10.96.120.15:80") },
          pods: { node1: ["other", "starting"], node2: ["other", "starting", "starting"] },
          decoded: [sec("NOTHING HELM-SPECIFIC", [["Deployment controller", "makes ReplicaSet web-6f7c9d8b4"], ["ReplicaSet controller", "makes 3 Pods"], ["helm", "is waiting on your laptop · the cluster doesn't know it exists"]])],
        }),
        ev({
          id: "hm9", at: 9000, src: API, dst: "helm", layer: "api", size: "1.1 KB", title: "READY", path: ["api", "you"],
          says: "helm's watch sees the Deployment become available, with all three Pods ready.",
          info: "WATCH MODIFIED deployments/web  ·  status: Current",
          res: { "web-rs": rs("3 Pods") },
          pods: { node1: ["other", "v1"], node2: ["other", "v1", "v1"] },
          decoded: [sec("--WAIT", [["Deployment web", "3/3 available · status Current", true], ["Service web", "has endpoints"], ["--timeout", "5m by default · past it, the release is marked failed"]])],
        }),
        ev({
          id: "hm10", at: 9100, src: "helm", dst: API, layer: "api", size: "9.8 KB", title: "DEPLOYED", path: ["you", "api"],
          says: "helm rewrites the record as deployed, and prints the chart's notes.",
          info: "PUT /api/v1/namespaces/default/secrets/sh.helm.release.v1.web.v1",
          res: { "helm-release": release(1, "deployed") },
          decoded: [sec("RECORD", [["labels.status", "pending-install → deployed", true], ["helm prints", "NAME: web · STATUS: deployed · REVISION: 1 · then templates/NOTES.txt, rendered"]])],
        }),
      ],
    },
    {
      title: "THE RELEASE RECORD",
      subtitle: "what Helm remembers, and where",
      body: "Everything Helm knows about release web is in that Secret. helm list finds releases by asking for Secrets labelled owner=helm. Inside, the release field holds one JSON document, gzipped and base64-encoded, then base64-encoded again by the Secret itself. Unpacked, it has the whole chart, templates and all, the values you supplied, the rendered manifest exactly as it was applied, and the status. That is how helm rollback works without the original chart file, and it's also why release records belong to whoever may read Secrets: your values, passwords included, are in there.",
      facts: [
        ["FOUND BY", "helm list → GET secrets?labelSelector=owner=helm"],
        ["UNPACK", "base64 -d | base64 -d | gunzip"],
        ["HOLDS", "chart · your values · rendered manifest · status"],
        ["KEPT", "the last 10 revisions · --history-max"],
      ],
      view: "cluster",
      focus: ["you", "api", "helm-release"],
      events: [
        ev({
          id: "hm11", at: 30 * MIN, src: "helm", dst: API, layer: "api", size: "10 KB", title: "HELM LIST", path: ["you", "api"],
          says: "helm list asks for every Secret labelled owner=helm in the namespace.",
          info: "GET /api/v1/namespaces/default/secrets?labelSelector=owner%3Dhelm",
          decoded: [sec("ONE RELEASE", [["NAME · REVISION", "web · 1"], ["STATUS", "deployed"], ["CHART · APP VERSION", "web-1.4.0 · 1.8.2"]])],
        }),
        ev({
          id: "hm12", at: 31 * MIN, src: "kubectl", dst: API, layer: "api", size: "10 KB", title: "INSIDE THE SECRET", path: ["you", "api"],
          says: "You unpack the record by hand. It holds the chart, your values and the exact manifest that was applied.",
          info: "kubectl get secret sh.helm.release.v1.web.v1 -o jsonpath='{.data.release}' | base64 -d | base64 -d | gunzip",
          decoded: [
            sec("RELEASE JSON", [["name · namespace · version", "web · default · 1"], ["info.status", "deployed"], ["chart", "Chart.yaml, values.yaml and every template"], ["config", "your values-prod.yaml, as given", true], ["manifest", "the 3 rendered objects, as applied"]]),
            sec("SO", [["helm get manifest web", "prints .manifest"], ["helm get values web", "prints .config"], ["anyone who can read Secrets", "can read your values too"]]),
          ],
        }),
      ],
    },
    {
      title: "AN UPGRADE, WITH A HOOK",
      subtitle: "migrate first, then roll",
      body: "Version 1.5.0 of the chart ships web 1.9.0, which needs a database migration before the new code runs. The chart says so with a hook: a Job annotated helm.sh/hook: pre-upgrade. helm upgrade reads revision 1's record, renders the new chart, and writes revision 2 as pending-upgrade. Before touching the Deployment, it creates the hook Job and waits for it to finish. Only then does it apply the new manifests. The Deployment's new image starts an ordinary rolling update, and when it's done revision 2 is deployed and revision 1 is marked superseded.",
      facts: [
        ["COMMAND", "helm upgrade web … --version 1.5.0 --wait"],
        ["HOOK", "Job web-migrate · pre-upgrade · deleted when it succeeds"],
        ["THEN", "image 1.8.2 → 1.9.0 · a rolling update"],
        ["RECORDS", "v1 superseded · v2 deployed"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "node2", "helm-release", "backup-job", "web-deploy", "web-rs", "web-rs2"],
      events: [
        ev({
          id: "hm13", at: 60 * MIN, src: "helm", dst: API, layer: "api", size: "11 KB", title: "REVISION 2, PENDING", path: ["you", "api"],
          says: "helm reads the last record, renders chart 1.5.0, and writes revision 2 as pending-upgrade.",
          info: "GET secrets?labelSelector=name=web,owner=helm  ·  POST secrets  sh.helm.release.v1.web.v2",
          res: { "helm-release": release(2, "pending-upgrade", "creating") },
          decoded: [sec("UPGRADE", [["from", "revision 1 · web-1.4.0 · app 1.8.2"], ["to", "revision 2 · web-1.5.0 · app 1.9.0", true], ["values", "yours from revision 1? only with --reuse-values · otherwise the chart's defaults plus what you pass now"]])],
        }),
        ev({
          id: "hm14", at: 60 * MIN + 200, src: "helm", dst: API, layer: "api", size: "1.9 KB", title: "PRE-UPGRADE HOOK", path: ["you", "api"],
          says: "Before anything else changes, helm creates the hook Job and waits for it.",
          info: "POST /apis/batch/v1/namespaces/default/jobs  web-migrate",
          res: { "backup-job": job("running", "creating") },
          pods: { node1: ["other", "v1"], node2: ["other", "v1", "v1", "starting"] },
          decoded: [sec("JOB WEB-MIGRATE", [["annotations", "helm.sh/hook: pre-upgrade · helm.sh/hook-delete-policy: before-hook-creation,hook-succeeded", true], ["command", "./migrate up"], ["helm", "waits until the Job completes · a failed Job fails the upgrade"]])],
        }),
        ev({
          id: "hm15", at: 60 * MIN + 41000, src: K2, dst: API, layer: "api", size: "0.8 KB", title: "MIGRATED", path: ["node2", "api"],
          says: "The migration finishes. The Job completes, and helm deletes it, as its policy says.",
          info: "PATCH jobs/web-migrate/status · succeeded 1  ·  DELETE jobs/web-migrate",
          res: { "backup-job": null },
          pods: { node1: ["other", "v1"], node2: ["other", "v1", "v1"] },
          decoded: [sec("HOOK", [["Job", "Complete · 1/1 · 40 s", true], ["hook-succeeded", "so helm deletes it"], ["hooks", "are not part of the release's manifest: helm doesn't track or upgrade them"]])],
        }),
        ev({
          id: "hm16", at: 60 * MIN + 41200, src: "helm", dst: API, layer: "api", size: "4.7 KB", title: "APPLY 1.5.0", path: ["you", "api"],
          says: "helm applies the new manifests. The Deployment's new image starts a rolling update.",
          info: "PATCH configmaps/web-config · services/web · deployments/web  (server-side apply)",
          res: { "web-deploy": dep("image 1.9.0"), "app-cm": cm("rev 2"), "web-rs2": rs2("1 Pod", "creating") },
          pods: { node1: ["other", "v1", "starting"], node2: ["other", "v1", "v1"] },
          decoded: [sec("CHANGED", [["Deployment web", "image …/web:1.8.2 → 1.9.0", true], ["ConfigMap web-config", "one key added: FEATURE_CART_V2"], ["Service web", "unchanged · the apply is a no-op"]])],
        }),
        ev({
          id: "hm17", at: 60 * MIN + 75000, src: "helm", dst: API, layer: "api", size: "21 KB", title: "DEPLOYED, SUPERSEDED", path: ["you", "api"],
          says: "The rollout is done. helm marks revision 2 deployed and revision 1 superseded.",
          info: "PUT secrets/sh.helm.release.v1.web.v2 · PUT secrets/sh.helm.release.v1.web.v1",
          res: { "helm-release": release(2, "deployed"), "web-rs": null, "web-rs2": rs2("3 Pods") },
          pods: { node1: ["other", "v2"], node2: ["other", "v2", "v2"] },
          decoded: [sec("RECORDS", [["v2", "pending-upgrade → deployed", true], ["v1", "deployed → superseded"], ["helm history web", "1 superseded · 2 deployed"]])],
        }),
      ],
    },
    {
      title: "ROLLBACK",
      subtitle: "the old manifest, as a new revision",
      body: "1.9.0 has a bug. helm rollback web 1 doesn't need the old chart: revision 1's record holds the exact manifest that was applied. Helm applies it again, so the Deployment's image goes back to 1.8.2 and the cluster rolls back the way it rolls forward, scaling the old ReplicaSet back up. History isn't rewritten. The rollback becomes revision 3, deployed, described as Rollback to 1, and revision 2 is superseded. The database migration is not undone: hooks only run when the chart says so, and this chart has no pre-rollback hook.",
      facts: [
        ["COMMAND", "helm rollback web 1 --wait"],
        ["APPLIES", "revision 1's stored manifest"],
        ["NEW RECORD", "v3 · deployed · Rollback to 1"],
        ["NOT UNDONE", "the migration · no pre-rollback hook"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "node2", "helm-release", "web-deploy", "web-rs", "web-rs2"],
      events: [
        ev({
          id: "hm18", at: 120 * MIN, src: "helm", dst: API, layer: "api", size: "4.6 KB", title: "APPLY REVISION 1'S MANIFEST", path: ["you", "api"],
          says: "helm reads revision 1's record and applies its manifest again.",
          info: "GET secrets/sh.helm.release.v1.web.v1  ·  PATCH deployments/web · configmaps/web-config",
          res: { "helm-release": release(3, "pending-rollback", "creating"), "web-deploy": dep("image 1.8.2"), "app-cm": cm("rev 3"), "web-rs": rs("scaling up", "creating") },
          pods: { node1: ["other", "v2", "starting"], node2: ["other", "v2", "v2"] },
          decoded: [sec("ROLLBACK", [["source", "the manifest stored in v1 · no chart download"], ["Deployment web", "image 1.9.0 → 1.8.2", true], ["the Deployment controller", "finds the old ReplicaSet by its template hash and scales it back up"]])],
        }),
        ev({
          id: "hm19", at: 120 * MIN + 34000, src: "helm", dst: API, layer: "api", size: "21 KB", title: "REVISION 3", path: ["you", "api"],
          says: "When the rollout is done, the rollback is recorded as revision 3. Revision 2 is superseded.",
          info: "PUT secrets/sh.helm.release.v1.web.v3 · PUT secrets/sh.helm.release.v1.web.v2",
          res: { "helm-release": release(3, "deployed"), "web-rs": rs("3 Pods"), "web-rs2": null },
          pods: { node1: ["other", "v1"], node2: ["other", "v1", "v1"] },
          decoded: [sec("HELM HISTORY WEB", [["1", "superseded · Install complete"], ["2", "superseded · Upgrade complete"], ["3", "deployed · Rollback to 1", true]])],
          note: "helm uninstall web deletes what the release's manifest lists, then the release records. Objects made by hooks, PVCs a StatefulSet created, and CRDs from a chart's crds/ folder all stay behind.",
        }),
      ],
    },
  ],
  timing: [
    { value: "t1", label: "fetch and render, on the laptop", layer: "net", start: 0, duration: 650 },
    { value: "t2", label: "apply, then wait for ready", layer: "api", start: 700, duration: 8400 },
    { value: "t3", label: "upgrade: hook Job", layer: "control", start: 60 * MIN + 200, duration: 40800 },
    { value: "t4", label: "upgrade: rolling update", layer: "node", start: 60 * MIN + 41200, duration: 33800 },
  ],
  timingNote: "Times from one illustrative run. With --wait, helm's own run lasts as long as the slowest Pod takes to become ready.",
  summary: {
    title: "A TEMPLATE ENGINE WITH A MEMORY",
    body: "Helm does its work on your laptop: it fetches a chart, layers your values over the chart's, renders the templates into plain YAML, and sends ordinary API requests, the same ones kubectl would. Once the objects exist, Kubernetes treats them like any others. What Helm adds is memory: one Secret per revision, holding the chart, your values and the exact manifest applied, which is what helm list, upgrade and rollback read. Hooks let a chart run a Job at a set moment, like a migration before an upgrade, but they sit outside that record and only run when asked.",
    facts: [
      ["WHERE IT RUNS", "your laptop · no server in the cluster"],
      ["WHAT IT SENDS", "server-side apply, in kind order"],
      ["WHAT IT KEEPS", "sh.helm.release.v1.<name>.v<n> · one Secret per revision"],
      ["NEXT", "Pod to Pod, same node"],
    ],
  },
}
