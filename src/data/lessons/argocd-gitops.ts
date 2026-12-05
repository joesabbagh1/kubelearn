import type { Lesson, PodLayout, Resource } from "../types"
import { ev, sec } from "./helpers"

const API = "kube-apiserver"
const CTRL = "application-controller"
const REPO = "repo-server"
const SERVER = "argocd-server"
const GITHUB = "GitHub"
const K1 = "kubelet · node-1"
const K2 = "kubelet · node-2"
const APP = "/apis/argoproj.io/v1alpha1/namespaces/argocd/applications/web"
const REPO_URL = "https://github.com/kubelearn/demo-config"
const IMAGE = "registry.example.com/shop/web"
const TRACK = "argocd.argoproj.io/tracking-id"
const GENERATE = "gRPC repository.RepoServerService/GenerateManifest → argocd-repo-server:8081"

const C1 = "9f3c2e1" // web 1.8.2, the first deploy
const C2 = "3f8a7c2" // web 1.9.0
const C3 = "9b2e4f7" // configmap.yaml deleted
const C4 = "c41d8e26" // web 1.9.1, an image that was never pushed
const C5 = "e07f5b3a" // the revert

const RS1 = "web-6f7c9d8b4" // the 1.8.2 template
const RS2 = "web-7b5d4c9f6" // the 1.9.0 template
const RS3 = "web-9e3f8a2c1" // the 1.9.1 template

const app = (sub: string, state?: Resource["state"]): Resource => ({ kind: "application", name: "Application web", sub, state })
const dep = (sub: string, state?: Resource["state"]): Resource => ({ kind: "deployment", name: "Deployment web", sub, state })
const rs = (sub: string, state?: Resource["state"]): Resource => ({ kind: "replicaset", name: "ReplicaSet …d8b4", sub, state })
const rs2 = (sub: string, state?: Resource["state"]): Resource => ({ kind: "replicaset", name: "ReplicaSet …c9f6", sub, state })
const rs3 = (sub: string, state?: Resource["state"]): Resource => ({ kind: "replicaset", name: "ReplicaSet …e7a1", sub, state })
const svc = (sub: string, state?: Resource["state"]): Resource => ({ kind: "service", name: "Service web", sub, state })
const cm = (sub: string, state?: Resource["state"]): Resource => ({ kind: "configmap", name: "ConfigMap web-config", sub, state })

/** Argo CD's own Pods are the two grey ones on node-1; web has one Pod there and two on node-2, as in every lesson */
const DEPLOYED: PodLayout = { node1: ["other", "other", "v1"], node2: ["other", "v1", "v1"] }
const ON_V2: PodLayout = { node1: ["other", "other", "v2"], node2: ["other", "v2", "v2"] }

export const argocdGitops: Lesson = {
  id: "argocd-gitops",
  title: "Deploy from Git with Argo CD",
  subtitle: "Sync, drift and self-heal",
  category: "app",
  seo: {
    title: "How Argo CD works: GitOps on Kubernetes",
    description: "How Argo CD deploys from Git, step by step: an Application, repo-server rendering Kustomize, the diff with live state, auto sync, webhooks, self-heal and prune.",
  },
  actors: ["you", "cp", "node1", "node2", "git", "web-app", "web-deploy", "web-rs", "web-rs2", "web-rs3", "web-svc", "app-cm"],
  opens: { node1: "argocd" },
  pods: { node1: ["other", "other"], node2: ["other"] },
  lanes: {
    kubectl: "you", git: "you",
    [API]: "control plane", etcd: "control plane", "kube-scheduler": "control plane", "kube-controller-manager": "control plane",
    "deployment ctrl": "control plane", "replicaset ctrl": "control plane",
    [CTRL]: "Argo CD", [REPO]: "Argo CD", [SERVER]: "Argo CD",
    [GITHUB]: "GitHub",
    [K1]: "node-1", [K2]: "node-2",
  },
  overview: {
    body: "So far every change to the cluster began with a kubectl command, and nothing remembers which commands were run. Argo CD moves the truth out of the terminal and into a Git repository. A controller in the cluster reads the repository, keeps a copy of the cluster in memory, and makes the second match the first. Follow the web app from an empty cluster to a Deployment nobody applied by hand, then through a commit, a change made with kubectl, a deleted file and a commit that could not roll out.",
    facts: [
      ["ARGO CD", "v3.6 · namespace argocd · on node-1"],
      ["REPOSITORY", "github.com/kubelearn/demo-config · apps/web"],
      ["POLICY", "automated · prune · selfHeal"],
      ["COMPARES", "on every change, and every 2 to 3 minutes"],
    ],
  },
  steps: [
    {
      title: "THE APPLICATION",
      subtitle: "one object that points at Git",
      body: "The link between a repository and a cluster is an Application, a custom resource Argo CD installs. This one says: read apps/web on main in the demo-config repository, deploy it to this cluster's default namespace, and keep it that way. Sync is automated, with two switches on: prune deletes what Git no longer lists, and selfHeal undoes changes made by hand. To Kubernetes none of this is special. The Application is an object like any other, and Argo CD is a controller watching for it.",
      facts: [
        ["KIND", "Application · argoproj.io/v1alpha1"],
        ["SOURCE", "github.com/kubelearn/demo-config · apps/web · main"],
        ["DESTINATION", "this cluster · namespace default"],
        ["POLICY", "automated · prune · selfHeal"],
      ],
      view: "cluster",
      focus: ["you", "api", "etcd", "node1", "git", "web-app"],
      events: [
        ev({
          id: "ag1", at: 0, src: "kubectl", dst: API, layer: "api", size: "1.1 KB", title: "CREATE THE APPLICATION", path: ["you", "api"],
          says: "You create an Application: a pointer at a folder in Git, and a place to deploy it to.",
          info: `kubectl apply -f application.yaml  →  POST ${APP}`,
          res: { "web-app": app("no status yet", "creating") },
          decoded: [
            sec("SPEC", [["source.repoURL", REPO_URL, true], ["source.targetRevision · path", "main · apps/web"], ["destination.server", "https://kubernetes.default.svc"], ["destination.namespace", "default"]]),
            sec("SYNC POLICY", [["automated", "{}", true], ["prune", "true · delete what Git no longer lists"], ["selfHeal", "true · undo changes made by hand"]]),
          ],
          note: "https://kubernetes.default.svc is the Service that leads back to this cluster's own API server. To deploy to another cluster you name it instead, and keep its credentials in a Secret in the argocd namespace.",
        }),
        ev({
          id: "ag2", at: 40, src: API, dst: "etcd", layer: "state", size: "1.1 KB", title: "SAVED", path: ["api", "etcd"],
          says: "The API server stores it like any other object. Nothing has read it yet.",
          info: "Txn put /registry/argoproj.io/applications/argocd/web",
          decoded: [sec("STORED", [["apiVersion · kind", "argoproj.io/v1alpha1 · Application"], ["namespace", "argocd · Argo CD's own"], ["status", "empty"]])],
        }),
        ev({
          id: "ag3", at: 300, src: API, dst: CTRL, layer: "control", size: "1.2 KB", title: "ARGO CD SEES IT", path: ["api", "node1"],
          says: "Argo CD's controller, watching Applications from node-1, gets the new one.",
          info: "WATCH ADDED applications.argoproj.io/web",
          res: { "web-app": app("no status yet") },
          decoded: [sec("APPLICATION-CONTROLLER", [["runs as", "a StatefulSet with one Pod, in the namespace argocd"], ["watches", "Applications, through a watch on the API server"], ["may", "anything in this cluster: its ServiceAccount has a role of * on *"], ["next", "reconcile web: read Git, read the cluster, compare"]])],
          note: "Three Pods do the work in this lesson. Four more come with the install: redis caches, argocd-dex-server handles single sign-on, the notifications controller sends alerts, and the ApplicationSet controller writes Applications from templates. Click node-1 to look inside.",
        }),
      ],
    },
    {
      title: "THE TARGET STATE",
      subtitle: "what Git says",
      body: "For every Application the controller asks the same question on every pass: does the cluster match Git? Git's half of the answer comes from the repo server. The controller asks it to render apps/web at main. The repo server asks GitHub which commit main points at, fetches, checks that commit out and runs the tool the folder needs, here Kustomize, which prints plain YAML. Back come three manifests, all tied to that one commit.",
      facts: [
        ["ASKS", "GenerateManifest · main · apps/web"],
        ["GIT", "ls-remote, fetch, then checkout at 9f3c2e1"],
        ["RENDER", "kustomize build apps/web"],
        ["RESULT", "3 manifests · ConfigMap, Service, Deployment"],
      ],
      view: "argocd",
      focus: ["ac.ctrl", "ac.repo", "ac.git"],
      events: [
        ev({
          id: "ag4", at: 400, src: CTRL, dst: REPO, layer: "control", size: "0.5 KB", title: "GENERATEMANIFEST", path: ["ac.ctrl", "ac.repo"],
          says: "The controller asks the repo server to turn apps/web at main into Kubernetes manifests.",
          info: GENERATE,
          decoded: [sec("REQUEST", [["repo", `${REPO_URL} · with its credentials`], ["revision", "main"], ["applicationSource.path", "apps/web"], ["appName · namespace", "web · default"]])],
        }),
        ev({
          id: "ag5", at: 450, src: REPO, dst: GITHUB, layer: "net", size: "1.4 KB", title: "LS-REMOTE", path: ["ac.repo", "ac.git"],
          says: "First the repo server asks GitHub which commit main points at.",
          info: "git ls-remote origin  →  refs/heads/main " + C1,
          decoded: [sec("REFS", [["refs/heads/main", `${C1}3fa7…`, true], ["what it settles", "main is a name that moves; a commit is not"], ["asked again", "whenever a refresh is requested"]])],
          note: "The repo server is the only Argo CD Pod that talks to Git. It holds a clone of every repository any Application reads, and needs credentials for private ones, stored in a Secret in the argocd namespace.",
        }),
        ev({
          id: "ag6", at: 700, src: REPO, dst: GITHUB, layer: "net", size: "0.9 KB", title: "GIT FETCH", path: ["ac.repo", "ac.git"],
          says: "The commit is not in its clone yet, so it fetches.",
          info: "git fetch origin --tags --force --prune",
          decoded: [sec("FETCH", [["first time", "git init, then every branch and tag"], ["--prune", "drops refs that were deleted on the server"], ["skipped later", "whenever the commit is already in the clone"]])],
        }),
        ev({
          id: "ag7", at: 1400, src: REPO, dst: CTRL, layer: "control", size: "3.1 KB", title: "THREE MANIFESTS", path: ["ac.repo", "ac.ctrl"],
          says: "It checks the commit out, runs Kustomize, and returns three manifests.",
          info: `git checkout --force ${C1}…  →  kustomize build apps/web`,
          decoded: [
            sec("RESPONSE", [["revision", `${C1}3fa7…`, true], ["manifests", "3 objects, as JSON"], ["commands", "kustomize build apps/web"]]),
            sec("RENDERED", [["ConfigMap web-config", "3 keys"], ["Service web", "ClusterIP · port 80 → 8080"], ["Deployment web", `${IMAGE}:1.8.2 · replicas 3`]]),
          ],
          note: "The repo server keeps its answer for a while, keyed on repository, commit and path, so being asked again for the same commit costs no Git and no Kustomize.",
        }),
      ],
    },
    {
      title: "OUT OF SYNC",
      subtitle: "what the cluster says",
      body: "Now the cluster's half. The controller does not ask the API server for objects one at a time. It keeps a copy of the whole cluster in memory: when it starts, it lists every kind of object, then holds a watch open on each. Reading live state is a lookup in that copy. Here it finds no ConfigMap, Service or Deployment that carries web's tracking annotation. Three objects are wanted and three are missing, so the Application is OutOfSync. Health is a separate judgement, about whether what is running works. Nothing is, so it is Missing. The controller writes both into the Application's status, where the web UI and argocd app get read them.",
      facts: [
        ["LIVE STATE", "the controller's own copy · fed by list and watch"],
        ["FOUND", "nothing · web was never deployed"],
        ["SYNC STATUS", "OutOfSync · 3 of 3 resources"],
        ["HEALTH", "Missing"],
      ],
      view: "argocd",
      focus: ["ac.ctrl", "ac.api"],
      events: [
        ev({
          id: "ag8", at: 1600, src: CTRL, dst: API, layer: "control", size: " - ", title: "ITS OWN COPY OF THE CLUSTER", path: ["ac.ctrl", "ac.api"],
          says: "Since it started, the controller has listed every kind of object and held a watch on each.",
          info: "LIST, then WATCH, for every kind of object the cluster offers",
          decoded: [sec("STARTED ONCE", [["GET /apis/apps/v1/deployments", "every Deployment, once"], ["then", "GET …/deployments?watch=true · every change from here on"], ["the same for", "ConfigMaps, Services, Pods and the rest"], ["since then", "a lookup here answers what is live"]])],
        }),
        ev({
          id: "ag9", at: 1700, src: CTRL, dst: CTRL, layer: "control", size: " - ", title: "THE DIFF", path: ["ac.ctrl", "ac.ctrl"],
          says: "Wanted three, found none. The Application is OutOfSync, and its health is Missing.",
          info: "target 3 resources · live 0",
          decoded: [
            sec("RESOURCE BY RESOURCE", [["ConfigMap default/web-config", "OutOfSync", true], ["Service default/web", "OutOfSync", true], ["Deployment default/web", "OutOfSync", true]]),
            sec("HOW IT KNOWS WHAT IS ITS", [["by", `${TRACK}: web:apps/Deployment:default/web`], ["an annotation", "on every object it applies · no label to clash with other tools"]]),
            sec("TWO SEPARATE ANSWERS", [["sync", "is the cluster what Git says? · OutOfSync"], ["health", "is what runs healthy? · Missing"], ["why two", "a sync can succeed and the app still fail to start"]]),
          ],
        }),
        ev({
          id: "ag10", at: 1750, src: CTRL, dst: API, layer: "api", size: "0.9 KB", title: "WRITE THE STATUS", path: ["ac.ctrl", "ac.api"],
          says: "It writes both into the Application, which is all the UI and the CLI ever show you.",
          info: `PATCH ${APP}  {"status": …}`,
          res: { "web-app": app("OutOfSync · Missing") },
          decoded: [sec("STATUS", [["sync.status", "OutOfSync", true], ["sync.revision", `${C1}3fa7…`], ["health.status", "Missing"], ["read by", "the web UI, argocd app get, kubectl get application web -o yaml"]])],
        }),
      ],
    },
    {
      title: "THE FIRST SYNC",
      subtitle: "apply, in a fixed order",
      body: "The policy is automated, so nobody presses Sync. In the same pass that found the difference, the controller starts an operation for commit 9f3c2e1. It tries every apply as a dry run first, and refuses to go on if one fails. Then it sends each manifest with kubectl apply, the very code kubectl runs: an object is created if it is missing and merged into if it exists, and the tracking annotation goes on with it. It goes in a fixed order by kind, a ConfigMap before the Service before the Deployment, so nothing starts before what it needs exists. Notice what Argo CD does not do. It creates no Pods. From here the Deployment controller takes over, exactly as in Deploy an app.",
      facts: [
        ["OPERATION", "sync · commit 9f3c2e1 · 3 resources"],
        ["HOW", "kubectl apply · a dry run of each first"],
        ["ORDER", "ConfigMap → Service → Deployment"],
        ["CREATES PODS", "no · the Deployment controller does"],
      ],
      view: "argocd",
      focus: ["ac.ctrl", "ac.api"],
      events: [
        ev({
          id: "ag11", at: 1900, src: CTRL, dst: CTRL, layer: "control", size: " - ", title: "SYNC STARTS", path: ["ac.ctrl", "ac.ctrl"],
          says: "Because the policy is automated, the controller starts a sync for commit 9f3c2e1 without being asked.",
          info: "operation: sync · 3 resources · no hooks",
          decoded: [sec("SYNC OPERATION", [["revision", `${C1}3fa7…`], ["initiatedBy", "automated", true], ["retry", "up to 5 times, if the API server refuses"], ["phases", "PreSync hooks, Sync, PostSync hooks · none declared here"]])],
          note: "A manifest can declare itself a hook, with the annotation argocd.argoproj.io/hook, and run before or after the rest: a database migration before, a smoke test after. Waves do the same with a number, inside a phase.",
        }),
        ev({
          id: "ag12", at: 1950, src: CTRL, dst: API, layer: "api", size: "1.8 KB", title: "DRY RUN, THEN CONFIGMAP AND SERVICE", path: ["ac.ctrl", "ac.api"],
          says: "All three applies are tried as dry runs first. Then the ConfigMap and the Service go, and nothing depends on them being late.",
          info: "kubectl apply: GET → 404, then POST …/configmaps → 201 Created  ·  the same for …/services",
          res: { "app-cm": cm("3 keys", "creating"), "web-svc": svc("no endpoints", "creating") },
          decoded: [
            sec("REQUEST", [["dry run", "all three first · nothing is sent to the cluster"], ["then", "POST, because the object does not exist yet"], ["saved with it", "kubectl.kubernetes.io/last-applied-configuration · for the next diff"], ["and", `${TRACK}: web:/ConfigMap/default/web-config`]]),
            sec("RESULT", [["configmap/web-config", "created", true], ["service/web", "created", true]]),
          ],
          note: "A sync option turns on server-side apply for this Application: ServerSideApply=true. Argo CD then sends each object as application/apply-patch+yaml, with the field manager argocd-controller. Use it for very large objects, and for objects that other tools change too.",
        }),
        ev({
          id: "ag13", at: 2000, src: CTRL, dst: API, layer: "api", size: "2.6 KB", title: "APPLY THE DEPLOYMENT", path: ["ac.ctrl", "ac.api"],
          says: "Then the Deployment, last by kind. This one request is all Argo CD ever sends about Pods.",
          info: "kubectl apply: GET → 404, then POST /apis/apps/v1/namespaces/default/deployments/web → 201 Created",
          res: { "web-deploy": dep("1.8.2 · 3 replicas", "creating"), "app-cm": cm("3 keys"), "web-svc": svc("no endpoints") },
          decoded: [
            sec("BODY · DEPLOYMENT", [["spec.replicas", "3"], ["…containers[web].image", `${IMAGE}:1.8.2`], [`annotations[${TRACK}]`, "web:apps/Deployment:default/web · how the controller will find it again"]]),
            sec("ORDER", [["rule", "phase, then wave, then kind, then name"], ["so", "a ConfigMap before the Service before the Deployment"], ["custom resources", "last, unless a wave says otherwise"]]),
            sec("RESULT", [["deployment.apps/web", "created", true], ["Pods", "made by the ReplicaSet, the scheduler and the kubelets"]]),
          ],
        }),
        ev({
          id: "ag14", at: 2100, src: CTRL, dst: API, layer: "api", size: "1.0 KB", title: "SYNC SUCCEEDED", path: ["ac.ctrl", "ac.api"],
          says: "All three applied. The controller records the outcome on the Application.",
          info: `PATCH ${APP}  status.operationState`,
          res: { "web-deploy": dep("1.8.2 · 3 replicas") },
          decoded: [sec("OPERATION STATE", [["phase", "Succeeded", true], ["message", "successfully synced (all tasks run)"], ["syncResult.revision", `${C1}3fa7…`], ["resources[].status", "Synced · Synced · Synced"], ["took", "200 ms"]])],
        }),
      ],
    },
    {
      title: "THE ROLLOUT",
      subtitle: "Argo CD is done; Kubernetes takes over",
      body: "Back out at the cluster. Nothing that follows is done by Argo CD. The Deployment controller creates a ReplicaSet, the scheduler places three Pods, the kubelets pull the image and start them, and the Service gets its endpoints. The controller only watches, and it has little to say. On its next pass the live Deployment is what Git's becomes when applied, so the Application is Synced, but it is not Healthy yet: no Pod is available. A few seconds later it is.",
      facts: [
        ["REPLICASET", "…d8b4 · 3 Pods of web:1.8.2"],
        ["SYNC STATUS", "Synced · the object is what Git says"],
        ["HEALTH", "Progressing until 3 of 3 Pods are available"],
        ["WHO RUNS THIS", "the Deployment controller, the scheduler, the kubelets"],
      ],
      view: "cluster",
      focus: ["kcm", "sched", "node1", "node2", "web-app", "web-deploy", "web-rs", "web-svc"],
      events: [
        ev({
          id: "ag15", at: 2150, src: "deployment ctrl", dst: API, layer: "control", size: "1.4 KB", title: "CREATE THE REPLICASET", path: ["web-deploy", "web-rs"],
          says: "The Deployment controller creates a ReplicaSet for the Pod template Argo CD applied.",
          info: `POST …/replicasets  ${RS1} · replicas 3`,
          res: { "web-rs": rs("wants 3 · v1.8.2", "creating") },
          decoded: [sec("BODY · REPLICASET", [["metadata.name", RS1], ["spec.replicas", "3"], ["ownerReferences[0]", "Deployment web"]])],
        }),
        ev({
          id: "ag16", at: 2200, src: "replicaset ctrl", dst: API, layer: "api", size: "2.3 KB", title: "CREATE THREE PODS", path: ["web-rs", "web-rs"],
          says: "It creates three Pods. None of them has a node yet.",
          info: "POST …/pods ×3  kq9tw · x2kqp · p8m4z",
          res: { "web-rs": rs("3 Pods · v1.8.2") },
          decoded: [sec("PODS", [[`${RS1}-kq9tw`, "Pending"], [`${RS1}-x2kqp`, "Pending"], [`${RS1}-p8m4z`, "Pending"], ["image", `${IMAGE}:1.8.2`]])],
        }),
        ev({
          id: "ag17", at: 2300, src: "kube-scheduler", dst: API, layer: "api", size: "0.3 KB", title: "BINDING ×3", path: ["sched", "api"],
          says: "The scheduler puts one on node-1 and two on node-2, as it always does.",
          info: "POST …/pods/{…}/binding → node-1, node-2, node-2",
          pods: { node1: ["other", "other", "starting"], node2: ["other", "starting", "starting"] },
          decoded: [sec("BINDINGS", [["kq9tw", "node-1"], ["x2kqp", "node-2"], ["p8m4z", "node-2"], ["the rest", "as in Deploy an app"]])],
        }),
        ev({
          id: "ag18", at: 2500, src: API, dst: CTRL, layer: "control", size: "1.3 KB", title: "ARGO CD SEES THE ROLLOUT START", path: ["api", "node1"],
          says: "The watch on the cluster brings the new Deployment, and the controller compares once more.",
          info: "WATCH MODIFIED Deployment default/web",
          res: { "web-app": app("Synced · Progressing") },
          decoded: [
            sec("HOW IT COMPARES", [["not", "the live object against the YAML"], ["but", "the live object against what it would become if Git's were applied"], ["so", "defaults Kubernetes filled in are no difference"], ["sync", "Synced", true]]),
            sec("HEALTH · DEPLOYMENT", [["rule", "as many updated and available replicas as spec asks for"], ["now", "0 of 3 available"], ["result", "Progressing · Waiting for rollout to finish: 0 of 3 updated replicas are available…"]]),
          ],
        }),
        ev({
          id: "ag19", at: 7000, src: K2, dst: API, layer: "api", size: "0.9 KB", title: "READY", path: ["node2", "api"],
          says: "Five seconds of pulling and starting later, all three Pods answer their readiness probe.",
          info: `PATCH …/pods/${RS1}-x2kqp/status  Ready=True ×3`,
          pods: DEPLOYED,
          res: { "web-rs": rs("3/3 · v1.8.2"), "web-svc": svc("endpoints: 3") },
          decoded: [sec("DEPLOYMENT STATUS", [["replicas · updatedReplicas", "3 · 3"], ["availableReplicas", "0 → 3", true], ["condition Available", "True · Deployment has minimum availability."]])],
        }),
        ev({
          id: "ag20", at: 7200, src: CTRL, dst: API, layer: "api", size: "0.9 KB", title: "HEALTHY", path: ["node1", "api"],
          says: "The controller looks again, finds three available Pods, and writes Healthy.",
          info: `PATCH ${APP}  {"status": {"health": {"status": "Healthy"}}}`,
          res: { "web-app": app("Synced · Healthy") },
          decoded: [sec("STATUS", [["health.status", "Healthy", true], ["event on the Application", "Updated health status: Progressing -> Healthy"], ["kinds with a check", "Deployment, Service, Ingress, Job, StatefulSet, DaemonSet…"]])],
          note: "The health checks are code in Argo CD's engine, one function per kind. A ClusterIP Service is Healthy the moment it exists: nobody tries to connect. For your own custom resources you can add a check as a small Lua script.",
        }),
      ],
    },
    {
      title: "A COMMIT",
      subtitle: "GitHub calls, and Argo CD fetches",
      body: "This is the part people mean by GitOps. Ten minutes later a teammate changes the image tag to 1.9.0 and merges. No kubectl touches the cluster. GitHub, given a webhook, posts the push to Argo CD's API server, which marks the Applications that read that repository for a refresh. The controller fetches again: main now points at 3f8a7c2, and the rendered Deployment differs from the live one in one field. Auto-sync applies it.",
      facts: [
        ["WEBHOOK", "POST /api/webhook · X-GitHub-Event: push"],
        ["NEW COMMIT", "3f8a7c2 · image web:1.9.0"],
        ["DIFF", "Deployment OutOfSync · ConfigMap and Service Synced"],
        ["WITHOUT A WEBHOOK", "found within 3 minutes, on the next regular pass"],
      ],
      view: "argocd",
      focus: ["ac.git", "ac.server", "ac.ctrl", "ac.repo", "ac.api"],
      events: [
        ev({
          id: "ag21", at: 600000, src: GITHUB, dst: SERVER, layer: "net", size: "6.2 KB", title: "WEBHOOK", path: ["ac.git", "ac.server"],
          says: "GitHub tells Argo CD that main just moved. It says where, not what to do.",
          info: "POST https://argocd.example.com/api/webhook",
          decoded: [
            sec("HEADERS", [["X-GitHub-Event", "push", true], ["X-Hub-Signature-256", "sha256=9c1f… · HMAC of the body, checked against argocd-secret"], ["content-type", "application/json"]]),
            sec("BODY · THE FIELDS USED", [["ref", "refs/heads/main"], ["before → after", `${C1}… → ${C2}…`, true], ["repository.html_url", REPO_URL], ["commits", "1 · modified: apps/web/deployment.yaml"]]),
          ],
          note: "The secret is optional. Without one the webhook is accepted unsigned, which loses little: all it can do is ask for a refresh, and those happen every two to three minutes anyway. On an install that faces the internet, set one.",
        }),
        ev({
          id: "ag22", at: 600040, src: SERVER, dst: API, layer: "api", size: "0.6 KB", title: "MARK FOR REFRESH", path: ["ac.server", "ac.api"],
          says: "argocd-server finds every Application that reads this repository and marks web for a refresh.",
          info: `PATCH ${APP}  metadata.annotations: argocd.argoproj.io/refresh=normal, …refresh-timestamp=…`,
          res: { "web-app": app("Synced · Healthy · refresh due") },
          decoded: [sec("HOW IT MATCHES", [["by", "spec.source.repoURL against repository.html_url, and the branch against targetRevision"], ["found", "Application web"], ["the same for", "every other Application that reads this repository"], ["then", "the controller removes both annotations once it has refreshed"]])],
        }),
        ev({
          id: "ag23", at: 600080, src: API, dst: CTRL, layer: "control", size: "1.3 KB", title: "THE WATCH FIRES", path: ["ac.api", "ac.ctrl"],
          says: "The controller's watch delivers the change: look at web again now, and ask Git what main is.",
          info: "WATCH MODIFIED applications.argoproj.io/web",
          decoded: [
            sec("WHY WAIT FOR A PUSH", [
              ["regular passes", "every 2 to 3 minutes: 120 s plus up to 60 s spread out"],
              ["a webhook", "brings a commit here in well under a second"],
              ["the same fetch", "either way"],
            ]),
          ],
        }),
        ev({
          id: "ag24", at: 600120, src: CTRL, dst: REPO, layer: "control", size: "0.5 KB", title: "GENERATEMANIFEST", path: ["ac.ctrl", "ac.repo"],
          says: "The same request as before: apps/web at main.",
          info: GENERATE,
          decoded: [sec("REQUEST", [["repo", REPO_URL], ["revision", "main"], ["applicationSource.path", "apps/web"]])],
        }),
        ev({
          id: "ag25", at: 600170, src: REPO, dst: GITHUB, layer: "net", size: "0.9 KB", title: "LS-REMOTE AND FETCH", path: ["ac.repo", "ac.git"],
          says: "This time main has moved, and the fetch brings the new commit back.",
          info: `git ls-remote origin → ${C2}…  ·  git fetch origin --tags --force --prune`,
          decoded: [sec("FROM GITHUB", [["refs/heads/main", `${C1}… → ${C2}…`, true], ["objects", "1 commit · 1 blob · 2.1 KB"]])],
        }),
        ev({
          id: "ag26", at: 601100, src: REPO, dst: CTRL, layer: "control", size: "3.1 KB", title: "ONE FIELD CHANGED", path: ["ac.repo", "ac.ctrl"],
          says: "Rendered at 3f8a7c2. The same three objects, with the image tag changed.",
          info: `git checkout --force ${C2}…  →  kustomize build apps/web`,
          decoded: [
            sec("RESPONSE", [["revision", `${C2}b91e…`, true], ["ConfigMap · Service", "unchanged"], ["Deployment", "…containers[web].image: web:1.8.2 → web:1.9.0"]]),
          ],
        }),
        ev({
          id: "ag27", at: 601200, src: CTRL, dst: CTRL, layer: "control", size: " - ", title: "THE DIFF", path: ["ac.ctrl", "ac.ctrl"],
          says: "Against the live Deployment, one line differs. OutOfSync again.",
          info: "argocd app diff web",
          res: { "web-app": app("OutOfSync") },
          decoded: [sec("DIFF", [["=====", "apps/Deployment default/web ======"], ["live", `${IMAGE}:1.8.2`], ["Git", `${IMAGE}:1.9.0`, true], ["in sync", "ConfigMap · Service"]])],
        }),
        ev({
          id: "ag28", at: 601300, src: CTRL, dst: API, layer: "api", size: "2.6 KB", title: "APPLY THE DEPLOYMENT", path: ["ac.ctrl", "ac.api"],
          says: "Auto-sync applies the object that differs. The other two were already right.",
          info: "kubectl apply: GET, then PATCH …/deployments/web → 200 OK",
          res: { "web-deploy": dep("1.9.0 · 3 replicas"), "web-app": app("syncing") },
          decoded: [sec("APPLY", [["changed", "…containers[web].image → web:1.9.0", true], ["result", "deployment.apps/web configured"], ["ConfigMap, Service", "applied again: unchanged"]])],
        }),
      ],
    },
    {
      title: "THE ROLLOUT, AGAIN",
      subtitle: "the one you already know",
      body: "Out at the cluster, the same thing happens as when you ran kubectl set image: a new Pod template, so a new ReplicaSet, and the Deployment controller swaps Pods one at a time with maxSurge 1 and maxUnavailable 0. Argo CD watches from the side. Sync status is already Synced, because the object in the API server is Git's object. Health follows the rollout: Progressing until all three new Pods are available, then Healthy.",
      facts: [
        ["NEW REPLICASET", "…c9f6 · web:1.9.0"],
        ["ROUNDS", "3 · about 11 s each, as in Rolling update"],
        ["DURING", "Synced · Progressing"],
        ["AFTER", "Synced · Healthy"],
      ],
      view: "cluster",
      focus: ["kcm", "sched", "node1", "node2", "web-app", "web-deploy", "web-rs", "web-rs2"],
      events: [
        ev({
          id: "ag29", at: 601350, src: "deployment ctrl", dst: API, layer: "api", size: "1.4 KB", title: "CREATE NEW REPLICASET", path: ["web-deploy", "web-rs2"],
          says: "The Deployment controller starts a ReplicaSet for the 1.9.0 template, with one Pod.",
          info: `POST …/replicasets  ${RS2} · replicas 1`,
          res: { "web-rs2": rs2("wants 1 · v1.9.0", "creating") },
          decoded: [sec("BODY · REPLICASET", [["metadata.name", RS2], ["spec.replicas", "1"], ["labels.pod-template-hash", "7b5d4c9f6"]])],
        }),
        ev({
          id: "ag30", at: 615000, src: "deployment ctrl", dst: API, layer: "control", size: " - ", title: "THREE ROUNDS", path: ["kcm", "node2"],
          says: "Three times over: a new Pod becomes Ready, and an old one is retired.",
          info: "+h4vzn · +m2xbd · +zq7wd ready   −kq9tw · −x2kqp · −p8m4z",
          pods: ON_V2,
          res: { "web-rs": rs("0 Pods · kept"), "web-rs2": rs2("3/3 · v1.9.0"), "web-svc": svc("endpoints: 3"), "web-app": app("Synced · Progressing") },
          decoded: [sec("ROUNDS", [["1", "+h4vzn on node-1 ready · −p8m4z"], ["2", "+m2xbd on node-2 ready · −kq9tw"], ["3", "+zq7wd on node-2 ready · −x2kqp"], ["ready Pods", "never fewer than 3"]])],
        }),
        ev({
          id: "ag31", at: 615200, src: CTRL, dst: API, layer: "api", size: "0.9 KB", title: "HEALTHY AGAIN", path: ["node1", "api"],
          says: "Argo CD's next look finds three available Pods of the new version.",
          info: `PATCH ${APP}  health.status → Healthy · sync.revision ${C2}…`,
          res: { "web-app": app("Synced · Healthy") },
          decoded: [sec("STATUS", [["sync.status · revision", `Synced · ${C2}…`], ["health.status", "Healthy", true], ["from push to Healthy", "about 15 s"]])],
        }),
      ],
    },
    {
      title: "SOMEONE USES KUBECTL",
      subtitle: "nothing stops a command",
      body: "Ten minutes later you are chasing a traffic spike and scale web by hand. Kubernetes has no idea that Argo CD manages this Deployment, so it does what kubectl says: two more Pods. Argo CD does not stop the command either. It cannot: it is a controller, not an admission webhook. What it can do is notice, and it notices at once. The change arrives on the same watch that keeps its copy of the cluster up to date.",
      facts: [
        ["COMMAND", "kubectl scale deployment web --replicas=5"],
        ["NOW", "5 Pods wanted · Git still says 3"],
        ["KUBERNETES", "obeys · RBAC is the only check"],
        ["ARGO CD", "sees it on its watch, at once"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "node2", "web-app", "web-deploy", "web-rs2"],
      events: [
        ev({
          id: "ag32", at: 1200000, src: "kubectl", dst: API, layer: "api", size: "0.2 KB", title: "SCALE TO FIVE", path: ["you", "api"],
          says: "You change the Deployment by hand. Nothing objects.",
          info: "PATCH …/deployments/web/scale  replicas 3 → 5",
          res: { "web-deploy": dep("1.9.0 · 5 replicas · by hand") },
          decoded: [sec("PATCH", [["spec.replicas", "3 → 5", true], ["who", "kubernetes-admin · your kubeconfig"], ["checked by", "RBAC, and nothing else"]])],
        }),
        ev({
          id: "ag33", at: 1200040, src: "replicaset ctrl", dst: API, layer: "api", size: "1.5 KB", title: "TWO MORE PODS", path: ["web-rs2", "web-rs2"],
          says: "The ReplicaSet creates two Pods. They will not have time to start.",
          info: `POST …/pods ×2  ${RS2}-t8wck · ${RS2}-n4pld`,
          pods: { node1: ["other", "other", "v2", "starting"], node2: ["other", "v2", "v2", "starting"] },
          res: { "web-rs2": rs2("5 Pods · Git says 3") },
          decoded: [sec("NEW PODS", [[`${RS2}-t8wck`, "node-1 · Pending"], [`${RS2}-n4pld`, "node-2 · Pending"], ["on Argo CD's watch", "MODIFIED Deployment default/web · spec.replicas 5", true]])],
        }),
      ],
    },
    {
      title: "SELF-HEAL",
      subtitle: "in the same second",
      body: "Inside node-1, the watch delivers the change and web goes to the front of the reconcile queue. This time Git is not asked: the commit is the one the controller already has. It compares the live Deployment with that and finds five where Git says three. OutOfSync. The policy says selfHeal, so in that same pass it starts a sync of the one object that drifted, and the apply puts replicas back to 3. With selfHeal off, Argo CD would report the drift and leave it. That is a choice teams make on purpose, to scale by hand during an incident.",
      facts: [
        ["FOUND", "spec.replicas 5 · Git says 3"],
        ["SELF-HEAL", "a sync of the drifted object, at once"],
        ["RESULT", "deployment.apps/web configured · back to 3"],
        ["WITHOUT SELF-HEAL", "OutOfSync, and it stays that way"],
      ],
      view: "argocd",
      focus: ["ac.ctrl", "ac.api"],
      events: [
        ev({
          id: "ag34", at: 1200150, src: API, dst: CTRL, layer: "control", size: "1.1 KB", title: "THE WATCH FIRES", path: ["ac.api", "ac.ctrl"],
          says: "The change arrives on the controller's watch on the cluster: Deployment web now wants five.",
          info: "WATCH MODIFIED Deployment default/web",
          decoded: [sec("ON THE STREAM", [["spec.replicas", "3 → 5", true], ["source", "the same watch that filled the controller's copy of the cluster"], ["effect", "web is reconciled now, against the commit it already has"]])],
        }),
        ev({
          id: "ag35", at: 1200200, src: CTRL, dst: CTRL, layer: "control", size: " - ", title: "THE DIFF", path: ["ac.ctrl", "ac.ctrl"],
          says: "Live wants five, Git wants three. OutOfSync, on one object.",
          info: "live spec.replicas 5 · target 3",
          res: { "web-app": app("OutOfSync") },
          decoded: [sec("DIFF", [["=====", "apps/Deployment default/web ======"], ["spec.replicas", "5 → 3"], ["others", "ConfigMap · Service · Synced"]])],
        }),
        ev({
          id: "ag36", at: 1200250, src: CTRL, dst: CTRL, layer: "control", size: " - ", title: "SELF-HEAL", path: ["ac.ctrl", "ac.ctrl"],
          says: "The policy says selfHeal, so the controller starts a sync without being asked.",
          info: "PUT …/applications/web  spec.operation: sync · resources: Deployment default/web",
          decoded: [sec("SELF-HEAL", [["what", "a sync of the one object that drifted · nothing else is sent"], ["revision", `${C2}… · Git did not change`], ["first try", "at once"], ["if the drift came back", "2 s, then 6 s, then 18 s · at most 5 min between tries"]])],
          note: "A sync that fails for a new commit is not retried like this. Auto-sync tries it once per revision, then stops and shows the error, until a new commit arrives or someone syncs by hand.",
        }),
        ev({
          id: "ag37", at: 1200500, src: CTRL, dst: API, layer: "api", size: "2.6 KB", title: "APPLY", path: ["ac.ctrl", "ac.api"],
          says: "One apply puts Git's Deployment back. The two new Pods are deleted, and the Application is Synced again.",
          info: "kubectl apply: PATCH …/deployments/web → 200 OK  ·  deployment.apps/web configured",
          pods: ON_V2,
          res: { "web-deploy": dep("1.9.0 · 3 replicas"), "web-rs2": rs2("3/3 · v1.9.0"), "web-svc": svc("endpoints: 3"), "web-app": app("Synced · Healthy") },
          decoded: [sec("APPLY", [["spec.replicas", "5 → 3", true], ["ReplicaSet", "deletes t8wck and n4pld, neither of them started"], ["from kubectl to undone", "half a second"], ["event on the Application", "Updated sync status: OutOfSync -> Synced"]])],
        }),
      ],
    },
    {
      title: "PRUNE",
      subtitle: "deleted from Git, so deleted from the cluster",
      body: "Prune is the other half of making the cluster match Git. A feature flag is retired, so a teammate deletes configmap.yaml and merges. The webhook and the fetch go as before. This time Git lists two objects where the cluster has three. The ConfigMap is still there, with web's tracking annotation, and Git no longer wants it. Because prune is on, the sync deletes it. With prune off, Argo CD would report the leftover and leave it: OutOfSync, for good. That is the default on purpose, so that an emptied folder cannot empty the cluster.",
      facts: [
        ["COMMIT", "9b2e4f7 · apps/web/configmap.yaml deleted"],
        ["FOUND", "ConfigMap default/web-config · in the cluster, not in Git"],
        ["PRUNE ON", "the sync deletes it"],
        ["PRUNE OFF", "OutOfSync · left in place"],
      ],
      view: "argocd",
      focus: ["ac.git", "ac.server", "ac.ctrl", "ac.repo", "ac.api"],
      events: [
        ev({
          id: "ag38", at: 1800000, src: GITHUB, dst: SERVER, layer: "net", size: "5.9 KB", title: "WEBHOOK", path: ["ac.git", "ac.server"],
          says: "Another push to main. This time a file was deleted.",
          info: `POST /api/webhook · push · ${C2}… → ${C3}…`,
          decoded: [sec("COMMIT", [["sha", `${C3}d02c…`, true], ["message", "Retire the checkout flag"], ["commits[0].removed", "apps/web/configmap.yaml"]])],
        }),
        ev({
          id: "ag39", at: 1800040, src: SERVER, dst: API, layer: "api", size: "0.6 KB", title: "REFRESH", path: ["ac.server", "ac.api"],
          says: "argocd-server marks web for a refresh, and the controller fetches and renders again.",
          info: "PATCH …/applications/web → watch → ls-remote → fetch → kustomize build",
          decoded: [sec("RENDERED", [["revision", `${C3}d02c…`, true], ["ConfigMap", "not listed any more"], ["Service · Deployment", "unchanged"]])],
        }),
        ev({
          id: "ag40", at: 1801500, src: CTRL, dst: CTRL, layer: "control", size: " - ", title: "ONE LEFTOVER", path: ["ac.ctrl", "ac.ctrl"],
          says: "The cluster has a ConfigMap that Git no longer lists.",
          info: "sync.status: OutOfSync · 1 resource requires pruning",
          res: { "web-app": app("OutOfSync · 1 to prune") },
          decoded: [
            sec("RESOURCE BY RESOURCE", [["Deployment default/web", "Synced"], ["Service default/web", "Synced"], ["ConfigMap default/web-config", "OutOfSync · requiresPruning", true]]),
            sec("TWO SAFETIES", [["prune off", "no auto sync at all, when pruning is the only thing to do"], ["never", "a sync that would delete every resource, unless allowEmpty is set"]]),
          ],
        }),
        ev({
          id: "ag41", at: 1801600, src: CTRL, dst: API, layer: "api", size: "0.2 KB", title: "DELETE THE CONFIGMAP", path: ["ac.ctrl", "ac.api"],
          says: "The sync deletes it, and records Pruned as that resource's result.",
          info: "DELETE /api/v1/namespaces/default/configmaps/web-config → 200 OK",
          res: { "app-cm": null, "web-app": app("Synced · Healthy") },
          decoded: [sec("RESULT", [['configmap "web-config"', "pruned", true], ["syncResult.resources[].status", "Synced · Synced · Pruned"], ["Deployment, Service", "applied again: unchanged"], ["propagation", "foreground · anything owned by the object goes first"]])],
        }),
      ],
    },
    {
      title: "A COMMIT THAT CANNOT ROLL OUT",
      subtitle: "Synced is not the same as healthy",
      body: "One more commit, at the end of the day: the image tag goes to 1.9.1, but CI has not pushed that image yet. Argo CD does exactly what it should: applies Git, and reports Synced. The rollout stalls, because the new Pod cannot pull its image. Nothing breaks: with maxUnavailable 0 the old Pods are never removed, so traffic keeps flowing on 1.9.0. For ten minutes the honest status is Synced and Progressing. Then the Deployment's progress deadline passes and it becomes Synced and Degraded. There is no rollback button for an automated Application, and there should not be. Git is the truth, so you fix Git: revert the commit, push, and Argo CD does the rest.",
      facts: [
        ["COMMIT", "c41d8e26 · image web:1.9.1 · never pushed to the registry"],
        ["ARGO CD", "Synced · Progressing, then Degraded after 600 s"],
        ["TRAFFIC", "3 Pods on 1.9.0 · undisturbed"],
        ["THE FIX", "git revert, then push"],
      ],
      view: "cluster",
      focus: ["you", "git", "kcm", "node1", "node2", "web-app", "web-deploy", "web-rs2", "web-rs3"],
      events: [
        ev({
          id: "ag42", at: 2400000, src: GITHUB, dst: CTRL, layer: "net", size: "5.8 KB", title: "WEBHOOK", path: ["git", "node1"],
          says: "The webhook brings commit c41d8e26. Argo CD fetches, diffs and applies it in two seconds.",
          info: `push ${C3}… → ${C4}…  ·  then deployment/apps/web configured`,
          res: { "web-deploy": dep("1.9.1 · rolling out"), "web-app": app("Synced") },
          decoded: [sec("COMMIT", [["sha", `${C4}9a51…`, true], ["change", "…containers[web].image: web:1.9.0 → web:1.9.1"], ["sync", "Synced · the live Deployment is what Git's becomes"]])],
        }),
        ev({
          id: "ag43", at: 2400350, src: "deployment ctrl", dst: API, layer: "api", size: "1.4 KB", title: "SURGE ONE", path: ["web-deploy", "web-rs3"],
          says: "A third ReplicaSet, for the 1.9.1 template, starts one Pod on node-1.",
          info: `POST …/replicasets  ${RS3} · replicas 1`,
          res: { "web-rs3": rs3("1 Pod · v1.9.1", "creating") },
          decoded: [sec("BODY · REPLICASET", [["metadata.name", RS3], ["spec.replicas", "1"], ["budget", "3 + 1 surge = 4 Pods at most"]])],
        }),
        ev({
          id: "ag44", at: 2409000, src: K1, dst: K1, layer: "drop", size: "0.1 KB", title: "IMAGEPULLBACKOFF", path: ["node1", "node1"],
          says: "node-1 cannot pull an image that was never pushed. The Pod sits there, and the rollout with it.",
          info: `Failed to pull image "${IMAGE}:1.9.1": not found`,
          pods: { node1: ["other", "other", "v2", "starting"], node2: ["other", "v2", "v2"] },
          res: { "web-rs3": rs3("1 Pod · never Ready"), "web-app": app("Synced · Progressing") },
          decoded: [
            sec("NODE-1", [["events", "Pulling… → Failed · ErrImagePull"], ["then", "ImagePullBackOff · retried with a growing delay"], ["readiness", "never passes"]]),
            sec("ARGO CD", [["sync", "Synced · the object is what Git says"], ["health", "Progressing · Waiting for rollout to finish: 1 out of 3 new replicas have been updated…", true], ["old Pods", "3 of 1.9.0, still serving"]]),
          ],
          note: "Argo CD's health check reads the Deployment's status. It does not know the image is missing. For that, read the Pod's events, as in Pulling an image.",
        }),
        ev({
          id: "ag45", at: 3000000, src: "kube-controller-manager", dst: API, layer: "drop", size: "0.4 KB", title: "TEN MINUTES: PROGRESS DEADLINE", path: ["kcm", "api"],
          says: "The Deployment controller gives up waiting: the rollout has exceeded its progress deadline. Argo CD now calls it Degraded.",
          info: "PATCH …/deployments/web/status  Progressing=False · ProgressDeadlineExceeded",
          res: { "web-app": app("Synced · Degraded") },
          decoded: [
            sec("DEPLOYMENT CONTROLLER", [["progressDeadlineSeconds", "600 · the default"], ["condition Progressing", "False · ProgressDeadlineExceeded", true], ["message", `ReplicaSet "${RS3}" has timed out progressing.`], ["old Pods", "still 3, still serving · the deadline changes nothing by itself"]]),
            sec("ARGO CD", [["sync", "Synced, still"], ["health", 'Degraded · Deployment "web" exceeded its progress deadline', true]]),
          ],
        }),
        ev({
          id: "ag46", at: 3006000, src: "git", dst: GITHUB, layer: "net", size: "0.9 KB", title: "REVERT", path: ["you", "git"],
          says: "A minute later you revert the commit and push. You never touch the cluster.",
          info: `git revert ${C4} && git push origin main  →  ${C5}`,
          decoded: [sec("COMMIT", [["sha", `${C5}…`, true], ["message", 'Revert "Bump web to 1.9.1"'], ["change", "…containers[web].image: web:1.9.1 → web:1.9.0"]])],
        }),
        ev({
          id: "ag47", at: 3006600, src: GITHUB, dst: CTRL, layer: "net", size: "5.8 KB", title: "WEBHOOK, AND BACK", path: ["git", "node1"],
          says: "The webhook brings the revert. Argo CD applies it, and the stuck Pod is removed.",
          info: `push ${C4}… → ${C5}…  ·  then deployment.apps/web configured`,
          pods: ON_V2,
          res: { "web-deploy": dep("1.9.0 · 3 replicas"), "web-rs3": rs3("0 Pods · kept"), "web-app": app("Synced · Healthy") },
          decoded: [
            sec("APPLY", [["…containers[web].image", "web:1.9.1 → web:1.9.0", true], ["ReplicaSet …c9f6", "still 3/3 · it never lost a Pod"], ["ReplicaSet …e7a1", "scaled to 0 · its Pod deleted"]]),
            sec("STATUS", [["sync", "Synced"], ["health", "Healthy", true], ["event on the Application", "Updated health status: Degraded -> Healthy"]]),
          ],
        }),
      ],
    },
  ],
  timing: [
    { value: "t1", label: "Application → first sync", layer: "control", start: 0, duration: 2100 },
    { value: "t2", label: "first rollout", layer: "node", start: 2150, duration: 5050 },
    { value: "t3", label: "commit → applied", layer: "control", start: 600000, duration: 1300 },
    { value: "t4", label: "rollout to 1.9.0", layer: "node", start: 601350, duration: 13850 },
    { value: "t5", label: "scaled by hand → undone", layer: "control", start: 1200000, duration: 500 },
    { value: "t6", label: "prune", layer: "control", start: 1800000, duration: 1600 },
    { value: "t7", label: "stuck until reverted", layer: "drop", start: 2400000, duration: 606600 },
  ],
  timingNote: "Times from one illustrative run, with ten minutes between each change. Two of them are defaults: a Deployment gives a rollout 600 s, progressDeadlineSeconds, before it is declared stuck, and Argo CD compares every Application with Git every 2 to 3 minutes, whether or not a webhook arrives.",
  summary: {
    title: "GIT IS THE ONLY WAY IN",
    body: "Argo CD is a reconcile loop whose input is a Git repository. On every pass it asks three things about each Application: what does Git say, what does the cluster say, and what does the policy want done about the difference. A commit reaches the cluster through a webhook, a fetch and an apply. A change made by hand arrives on a watch and is, with selfHeal, undone within the second. A file deleted from Git is deleted from the cluster. And Synced only means the cluster matches Git. Whether the app works is the other half, health, and it is the half that catches a bad commit.",
    facts: [
      ["TARGET STATE", "rendered by repo-server · tied to one commit"],
      ["LIVE STATE", "the controller's own copy · fed by list and watch"],
      ["REFRESH", "at once on a webhook · otherwise every 2 to 3 min"],
      ["NEXT", "Installing a Helm chart"],
    ],
  },
}
