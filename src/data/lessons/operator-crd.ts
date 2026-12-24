import type { Lesson, Resource } from "../types"
import { ev, sec } from "./helpers"

const API = "kube-apiserver"
const OP = "postgres-operator"
const STSC = "statefulset ctrl"
const GC = "garbage collector"
const K1 = "kubelet · node-1"
const K2 = "kubelet · node-2"
const GROUP = "db.example.com"
const MIN = 60_000

const crd = (sub: string, state?: Resource["state"]): Resource => ({ kind: "crd", name: "CRD postgreses", sub, state })
const pg = (sub: string, state?: Resource["state"]): Resource => ({ kind: "database", name: "Postgres orders", sub, state })
const sts = (sub: string, state?: Resource["state"]): Resource => ({ kind: "statefulset", name: "StatefulSet orders", sub, state })
const svc = (sub: string, state?: Resource["state"]): Resource => ({ kind: "service", name: "Service orders-rw", sub, state })
const secret = (sub: string, state?: Resource["state"]): Resource => ({ kind: "secret", name: "Secret orders-app", sub, state })

export const operatorCrd: Lesson = {
  id: "operator-crd",
  title: "How an operator works",
  subtitle: "A custom resource and its controller",
  category: "control",
  seo: {
    title: "Kubernetes operators and CRDs, step by step",
    description: "See how a Kubernetes operator works: a CRD adds a new kind to the API, a controller watches it, builds a Postgres cluster and handles a failover.",
  },
  actors: ["you", "cp", "node1", "node2", "op-crd", "op-db", "op-sts", "op-svc", "op-secret"],
  pods: { node1: ["other"], node2: ["other"] },
  lanes: {
    kubectl: "you",
    [API]: "API server", etcd: "etcd",
    [STSC]: "controller manager", [GC]: "controller manager", "endpointslice ctrl": "controller manager",
    [OP]: "operator · node-1", [K1]: "node-1", [K2]: "node-2",
  },
  overview: {
    body: "Kubernetes knows what a Deployment is. It has never heard of a Postgres cluster. Teach it: first a CustomResourceDefinition adds the kind to the API, then an operator, an ordinary Pod running a control loop, makes it mean something. Watch five lines of YAML become a primary and a replica, and then see the operator do the one thing no built-in controller can: decide which copy of the database takes over.",
    facts: [
      ["THE KIND", `postgreses.${GROUP}`],
      ["THE OBJECT", "Postgres orders · replicas 2"],
      ["THE OPERATOR", "one Pod on node-1"],
      ["MADE FROM", "a CRD + a controller. Nothing else."],
    ],
  },
  steps: [
    {
      title: "A NEW KIND",
      subtitle: "the API server learns a word",
      body: "You apply a CustomResourceDefinition. It holds a group, a kind, its plural and a schema for the fields. No code is loaded and nothing restarts: the API server saves the definition, checks that the names are free, and starts serving a new path. From then on kubectl get postgreses works as it does for Pods, with RBAC, watches and validation included.",
      facts: [
        ["GROUP", GROUP],
        ["KIND", "Postgres · plural postgreses"],
        ["NEW PATH", `/apis/${GROUP}/v1/…/postgreses`],
        ["COMES FOR FREE", "etcd, RBAC, watch, validation"],
      ],
      view: "cluster",
      focus: ["you", "api", "etcd", "op-crd"],
      events: [
        ev({
          id: "op1", at: 0, src: "kubectl", dst: API, layer: "api", size: "2.8 KB", title: "APPLY THE CRD", path: ["you", "api"],
          says: "You apply a CustomResourceDefinition that describes a kind called Postgres.",
          info: "POST /apis/apiextensions.k8s.io/v1/customresourcedefinitions",
          res: { "op-crd": crd("being checked", "creating") },
          decoded: [
            sec("SPEC", [["group", GROUP], ["names.kind", "Postgres", true], ["names.plural", "postgreses"], ["scope", "Namespaced"]]),
            sec("VERSIONS[0]", [["name", "v1"], ["served · storage", "true · true"], ["schema: spec.replicas", "integer, minimum 1", true], ["schema: spec.storage", "string"], ["subresources", "status"]]),
          ],
          note: "The CRD's own name must be the plural and the group together: postgreses.db.example.com.",
        }),
        ev({
          id: "op2", at: 12, src: API, dst: "etcd", layer: "state", size: "3.1 KB", title: "SAVE THE DEFINITION", path: ["api", "etcd"],
          says: "The definition is saved like any other object.",
          info: "Txn put /registry/apiextensions.k8s.io/customresourcedefinitions/…",
          decoded: [sec("KEY", [["under", "/registry/apiextensions.k8s.io/customresourcedefinitions/"], ["name", `postgreses.${GROUP}`]])],
        }),
        ev({
          id: "op3", at: 60, src: API, dst: API, layer: "api", size: " - ", title: "ESTABLISHED", path: ["api", "api"],
          says: "The names are free, so the API server starts serving the new path.",
          info: "conditions: NamesAccepted=True · Established=True",
          res: { "op-crd": crd("Established") },
          decoded: [sec("STATUS.CONDITIONS", [["NamesAccepted", "True - no other kind uses them"], ["Established", "True", true], ["now served", `/apis/${GROUP}/v1/namespaces/*/postgreses`, true]])],
          note: "The controllers that do this run inside the API server. A script that applies a CRD and then an object of that kind should wait in between: kubectl wait --for=condition=Established.",
        }),
      ],
    },
    {
      title: "ONLY A RECORD",
      subtitle: "saved, valid, and nothing happens",
      body: "Now create one: a Postgres called orders with two replicas and 20Gi. The API server checks it against your schema and saves it. And then nothing. No Pod starts and nobody complains, because no controller watches this kind. A custom resource without its controller is a note in a database.",
      facts: [
        ["OBJECT", "Postgres orders · replicas 2"],
        ["VALIDATED AGAINST", "the CRD's OpenAPI schema"],
        ["STATUS", "empty"],
        ["PODS", "none, for as long as you wait"],
      ],
      view: "cluster",
      focus: ["you", "api", "etcd", "op-crd", "op-db"],
      events: [
        ev({
          id: "op4", at: 20000, src: "kubectl", dst: API, layer: "drop", size: "0.4 KB", title: "THE SCHEMA SAYS NO", path: ["you", "api"],
          says: "Your first try says replicas: two. The schema wants a number, so it's refused.",
          info: `POST /apis/${GROUP}/v1/namespaces/default/postgreses → 422`,
          decoded: [sec("RESPONSE · 422 INVALID", [["field", "spec.replicas"], ["message", 'Invalid value: "string": spec.replicas in body must be of type integer: "string"', true]])],
          note: "The schema you wrote does this, with no code of yours running. For rules across fields, add CEL expressions under x-kubernetes-validations.",
        }),
        ev({
          id: "op5", at: 45000, src: "kubectl", dst: API, layer: "api", size: "0.4 KB", title: "CREATE ORDERS", path: ["you", "api"],
          says: "With replicas: 2 the API server accepts it.",
          info: `POST /apis/${GROUP}/v1/namespaces/default/postgreses → 201`,
          decoded: [sec("BODY · POSTGRES", [["apiVersion", `${GROUP}/v1`], ["kind", "Postgres"], ["metadata.name", "orders"], ["spec.replicas", "2", true], ["spec.storage", "20Gi"]])],
        }),
        ev({
          id: "op6", at: 45004, src: API, dst: "etcd", layer: "state", size: "0.7 KB", title: "SAVED, AND SILENCE", path: ["api", "etcd"],
          says: "It's saved in etcd. Nobody watches this kind yet, so nothing else happens.",
          info: `Txn put /registry/${GROUP}/postgreses/default/orders`,
          res: { "op-db": pg("no status") },
          decoded: [sec("WHO REACTS", [["deployment, replicaset, … ctrls", "don't know this kind"], ["scheduler", "no Pod to place"], ["result", "a record", true]])],
        }),
      ],
    },
    {
      title: "THE OPERATOR ARRIVES",
      subtitle: "an ordinary Pod with an API client",
      body: "You install the operator: a Deployment, a ServiceAccount and the RBAC rules it needs. It isn't a plugin and has no special place in the cluster. Its Pod starts on node-1, takes a Lease so that only one copy acts at a time, then lists all Postgres objects and watches for more. The list already holds orders. It doesn't matter that the object came first.",
      facts: [
        ["RUNS AS", "a Deployment, 1 replica"],
        ["MAY TOUCH", "what its ClusterRole lists"],
        ["LEASE", "one leader acts, others wait"],
        ["FIRST CALL", "list, then watch"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "op-db"],
      events: [
        ev({
          id: "op7", at: MIN, src: "kubectl", dst: API, layer: "api", size: "6.4 KB", title: "INSTALL THE OPERATOR", path: ["you", "api"],
          says: "You apply the operator's Deployment and the permissions it needs.",
          info: "kubectl apply -f postgres-operator.yaml",
          pods: { node1: ["other", "starting"] },
          decoded: [sec("CLUSTERROLE", [[`${GROUP}/postgreses`, "get, list, watch"], [`${GROUP}/postgreses/status`, "update, patch"], ["statefulsets · services · secrets", "get, list, watch, create, update, patch", true], ["pods", "get, list, watch, patch"]])],
          note: "These rights are worth reading before you install any operator. One that manages Secrets in every namespace can read all of them.",
        }),
        ev({
          id: "op8", at: MIN + 4000, src: OP, dst: API, layer: "api", size: "0.4 KB", title: "TAKE THE LEASE", path: ["node1", "api"],
          says: "Its Pod is up on node-1. It takes a Lease, so a second copy would wait.",
          info: "POST /apis/coordination.k8s.io/v1/…/leases",
          pods: { node1: ["other", "other"] },
          decoded: [sec("LEASE", [["holderIdentity", "postgres-operator-…-c5v9n", true], ["leaseDurationSeconds", "15"], ["renewed", "while it runs"]])],
        }),
        ev({
          id: "op9", at: MIN + 4100, src: OP, dst: API, layer: "control", size: "0.9 KB", title: "LIST, THEN WATCH", path: ["node1", "api"],
          says: "It lists every Postgres in the cluster and keeps a watch open for changes.",
          info: `GET /apis/${GROUP}/v1/postgreses?watch=true…`,
          decoded: [sec("INFORMER CACHE", [["default/orders", "replicas 2 · no status", true], ["work queue", "default/orders"]])],
          note: "This is the same list-and-watch every built-in controller uses. The operator only does it from a worker node.",
        }),
      ],
    },
    {
      title: "RECONCILE",
      subtitle: "from five lines to three objects",
      body: "The operator takes orders off its queue and asks what every controller asks: what should exist, and what does? Nothing does. So it creates a Secret with a generated password, a Service for writes and a StatefulSet. Each one carries an ownerReference back to orders. It stops there: these are kinds the cluster already knows how to run.",
      facts: [
        ["WANT", "Secret · Service · StatefulSet"],
        ["HAVE", "nothing"],
        ["OWNERREFERENCE", "Postgres orders, by UID"],
        ["RUNS AGAIN", "on every change to any of them"],
      ],
      view: "cluster",
      focus: ["api", "node1", "op-db", "op-sts", "op-svc", "op-secret"],
      events: [
        ev({
          id: "op10", at: MIN + 4150, src: OP, dst: OP, layer: "control", size: " - ", title: "THE DIFF", path: ["node1", "node1"],
          says: "It compares what orders asks for with what is there. Everything is missing.",
          info: "reconcile default/orders",
          decoded: [sec("DESIRED VS ACTUAL", [["Secret orders-app", "missing → create", true], ["Service orders-rw", "missing → create", true], ["StatefulSet orders", "missing → create", true]])],
        }),
        ev({
          id: "op11", at: MIN + 4180, src: OP, dst: API, layer: "api", size: "0.6 KB", title: "A PASSWORD", path: ["node1", "api"],
          says: "It makes up a password and stores it in a Secret for the app to use.",
          info: "POST /api/v1/namespaces/default/secrets",
          res: { "op-secret": secret("username · password") },
          decoded: [sec("SECRET", [["metadata.name", "orders-app"], ["ownerReferences[0]", "Postgres orders · controller: true", true], ["data", "username, password"]])],
        }),
        ev({
          id: "op12", at: MIN + 4210, src: OP, dst: API, layer: "api", size: "0.6 KB", title: "A DOOR FOR WRITES", path: ["node1", "api"],
          says: "It creates a Service that selects only the Pod labelled as the primary.",
          info: "POST /api/v1/namespaces/default/services",
          res: { "op-svc": svc("role=primary · :5432") },
          decoded: [sec("SERVICE", [["metadata.name", "orders-rw"], ["spec.selector", "cluster: orders, role: primary", true], ["clusterIP", "10.96.88.20"], ["port", "5432"]])],
          note: "Remember that role label. Nothing in Kubernetes sets it.",
        }),
        ev({
          id: "op13", at: MIN + 4250, src: OP, dst: API, layer: "api", size: "3.2 KB", title: "A STATEFULSET", path: ["node1", "api"],
          says: "And it creates a StatefulSet with two replicas and a volume for each.",
          info: "POST /apis/apps/v1/namespaces/default/statefulsets",
          res: { "op-sts": sts("replicas 0/2") },
          decoded: [sec("STATEFULSET", [["metadata.name", "orders"], ["ownerReferences[0]", "Postgres orders · controller: true", true], ["spec.replicas", "2"], ["volumeClaimTemplates", "data · 20Gi"]])],
        }),
      ],
    },
    {
      title: "THE BUILT-INS TAKE OVER",
      subtitle: "controllers on top of controllers",
      body: "From here the machinery is familiar. The StatefulSet controller creates orders-0, the scheduler places it, a kubelet starts it, and when it's Ready orders-1 follows. The operator watches from the side. Once orders-0 answers, it labels it as the primary, and orders-1 joins as a replica. Then it writes a status that a person can read.",
      facts: [
        ["ORDERS-0", "node-2 · role=primary"],
        ["ORDERS-1", "node-1 · role=replica"],
        ["STATUS", "Ready 2/2 · primary orders-0"],
        ["ASK", "kubectl get postgreses"],
      ],
      view: "cluster",
      focus: ["api", "kcm", "node1", "node2", "op-db", "op-sts", "op-svc"],
      events: [
        ev({
          id: "op14", at: MIN + 4300, src: STSC, dst: API, layer: "control", size: "2.6 KB", title: "ORDERS-0 FIRST", path: ["kcm", "api"],
          says: "The StatefulSet controller creates the first Pod. The scheduler puts it on node-2.",
          info: "POST /api/v1/namespaces/default/pods  orders-0",
          pods: { node2: ["other", "starting"] },
          decoded: [sec("POD", [["metadata.name", "orders-0"], ["ownerReferences[0]", "StatefulSet orders", true], ["spec.nodeName", "node-2, once bound"]])],
        }),
        ev({
          id: "op15", at: MIN + 16000, src: K2, dst: API, layer: "node", size: "1.1 KB", title: "ORDERS-0 IS READY", path: ["node2", "api"],
          says: "orders-0 has set up an empty database and is Ready.",
          info: "PATCH …/pods/orders-0/status  Ready=True",
          pods: { node2: ["other", "v2"] },
          res: { "op-sts": sts("replicas 1/2") },
          decoded: [sec("STATUS PATCH", [["Ready", "True", true], ["podIP", "10.244.2.41"]])],
        }),
        ev({
          id: "op16", at: MIN + 16100, src: OP, dst: API, layer: "api", size: "0.2 KB", title: "YOU ARE THE PRIMARY", path: ["node1", "api"],
          says: "The operator labels orders-0 as the primary, and the Service gets its first endpoint.",
          info: "PATCH …/pods/orders-0  labels role=primary",
          res: { "op-svc": svc("→ orders-0") },
          decoded: [sec("PATCH", [["metadata.labels.role", "(none) → primary", true], ["Service orders-rw", "endpoint 10.244.2.41:5432", true]])],
        }),
        ev({
          id: "op17", at: MIN + 30000, src: K1, dst: API, layer: "node", size: "1.1 KB", title: "ORDERS-1 FOLLOWS", path: ["node1", "api"],
          says: "orders-1 starts on node-1, copies the data and streams changes from the primary.",
          info: "PATCH …/pods/orders-1/status  Ready=True",
          pods: { node1: ["other", "other", "v2"] },
          res: { "op-sts": sts("replicas 2/2") },
          decoded: [sec("ORDERS-1", [["Ready", "True"], ["labels.role", "replica", true], ["replicates from", "orders-0"]])],
        }),
        ev({
          id: "op18", at: MIN + 30100, src: OP, dst: API, layer: "api", size: "0.5 KB", title: "WRITE THE STATUS", path: ["node1", "api"],
          says: "The operator reports back on the object you created.",
          info: `PATCH /apis/${GROUP}/v1/…/postgreses/orders/status`,
          res: { "op-db": pg("Ready 2/2") },
          decoded: [sec("STATUS", [["readyReplicas", "2", true], ["primary", "orders-0", true], ["conditions.Ready", "True"]])],
          note: "Status is a separate subresource. You write spec and the operator writes status, each with its own permission.",
        }),
      ],
    },
    {
      title: "WHAT ONLY IT KNOWS",
      subtitle: "a failover, decided in code",
      body: "node-2 loses power, and the primary with it. The StatefulSet controller can't help: it won't start a second orders-0 while the first might still be running, and it has no idea what a primary is. The operator does. It checks how far orders-1 has got, promotes it, and moves the role label. The Service follows the label. This step is the reason operators exist.",
      facts: [
        ["LOST", "node-2 · orders-0 · the primary"],
        ["STATEFULSET", "waits: orders-0 may still run"],
        ["OPERATOR", "promotes orders-1"],
        ["CLIENTS", "same name: orders-rw"],
      ],
      view: "cluster",
      focus: ["api", "kcm", "node1", "node2", "op-db", "op-svc"],
      events: [
        ev({
          id: "op19", at: 10 * MIN, src: OP, dst: "orders-0", layer: "drop", size: "0.1 KB", title: "NO ANSWER", path: ["node1", "node2"],
          says: "The operator checks orders-0 every few seconds. Now nothing comes back.",
          info: "connect 10.244.2.41:5432 → timeout",
          decoded: [sec("HEALTH CHECK", [["orders-0", "timeout ×3", true], ["orders-1", "ok"], ["decision", "wait 30 s, then fail over"]])],
          note: "The delay is this operator's setting. Too short and a network hiccup causes a failover; too long and writes stay down.",
        }),
        ev({
          id: "op20", at: 10 * MIN + 30000, src: OP, dst: "orders-1", layer: "control", size: "0.2 KB", title: "PROMOTE ORDERS-1", path: ["node1", "node1"],
          says: "After 30 seconds it tells orders-1 to stop following and accept writes.",
          info: "SELECT pg_promote();",
          decoded: [sec("BEFORE PROMOTING", [["replayed up to", "0/5A3F1C8", true], ["last known primary position", "0/5A3F1C8"], ["lost", "nothing that the operator knows of"]])],
          note: "Replication here is asynchronous, so writes from the last moment can be lost. The old primary must also be kept from taking writes if it was only cut off. That is called fencing, and it's where good operators differ from simple ones.",
        }),
        ev({
          id: "op21", at: 10 * MIN + 31000, src: OP, dst: API, layer: "api", size: "0.4 KB", title: "MOVE THE LABEL", path: ["node1", "api"],
          says: "It takes the primary label off orders-0 and puts it on orders-1.",
          info: "PATCH …/pods/orders-0  role=replica · PATCH …/pods/orders-1  role=primary",
          res: { "op-db": pg("Failing over") },
          decoded: [sec("LABELS", [["orders-0", "primary → replica", true], ["orders-1", "replica → primary", true]])],
        }),
        ev({
          id: "op22", at: 10 * MIN + 31060, src: "endpointslice ctrl", dst: API, layer: "control", size: "0.6 KB", title: "THE SERVICE FOLLOWS", path: ["kcm", "api"],
          says: "A built-in controller sees the labels change and points the Service at orders-1.",
          info: "PUT …/endpointslices/orders-rw-…",
          res: { "op-svc": svc("→ orders-1"), "op-db": pg("Degraded 1/2") },
          decoded: [sec("ENDPOINTS", [["before", "10.244.2.41:5432 (orders-0)"], ["after", "10.244.1.37:5432 (orders-1)", true]])],
          note: "Open connections to orders-0 are gone, so apps have to reconnect. The name and the address they connect to stay the same.",
        }),
      ],
    },
    {
      title: "GONE TOGETHER",
      subtitle: "one delete, and the owner references",
      body: "Later node-2 is back and orders-0 has rejoined as a replica. You no longer need the database, so you delete the one object you made. The operator does nothing here. The garbage collector finds objects whose owner no longer exists and deletes them: the Secret, the Service, the StatefulSet, then its Pods. The volumes stay, because a StatefulSet keeps its claims unless told otherwise.",
      facts: [
        ["YOU DELETE", "1 object"],
        ["COLLECTED", "Secret · Service · StatefulSet · Pods"],
        ["KEPT", "PVCs data-orders-0, data-orders-1"],
        ["DELETING THE CRD", "deletes every Postgres object"],
      ],
      view: "cluster",
      focus: ["you", "api", "kcm", "op-db", "op-sts", "op-svc", "op-secret"],
      events: [
        ev({
          id: "op23", at: 60 * MIN, src: "kubectl", dst: API, layer: "api", size: "0.2 KB", title: "DELETE ORDERS", path: ["you", "api"],
          says: "You delete the Postgres object. It has no finalizer, so it's gone at once.",
          info: `DELETE /apis/${GROUP}/v1/…/postgreses/orders`,
          res: { "op-db": null },
          decoded: [sec("DELETE", [["finalizers", "none"], ["propagationPolicy", "Background", true]])],
          note: "An operator that must clean up something outside the cluster adds a finalizer, so that it gets a turn first. Why is my namespace stuck? shows what happens if that operator is gone.",
        }),
        ev({
          id: "op24", at: 60 * MIN + 200, src: GC, dst: API, layer: "control", size: "0.6 KB", title: "OWNERLESS", path: ["kcm", "api"],
          says: "The garbage collector finds three objects whose owner is gone, and deletes them.",
          info: "DELETE secrets/orders-app · services/orders-rw · statefulsets/orders",
          res: { "op-secret": null, "op-svc": null, "op-sts": sts("deleted", "terminating") },
          pods: { node1: ["other", "other", "terminating"], node2: ["other", "terminating"] },
          decoded: [sec("OWNER CHECK", [["owner", "Postgres orders, by UID"], ["still there", "no", true], ["dependents", "3 deleted", true]])],
        }),
        ev({
          id: "op25", at: 60 * MIN + 3000, src: K2, dst: API, layer: "node", size: "0.3 KB", title: "THE LAST POD", path: ["node2", "api"],
          says: "The Pods shut down and go too. The two volumes are still there.",
          info: "kubectl get pvc → data-orders-0, data-orders-1 · Bound",
          res: { "op-sts": null },
          pods: { node1: ["other", "other"], node2: ["other"] },
          decoded: [sec("LEFT BEHIND", [["PVC data-orders-0", "Bound · 20Gi", true], ["PVC data-orders-1", "Bound · 20Gi", true], ["why", "persistentVolumeClaimRetentionPolicy.whenDeleted: Retain"]])],
        }),
      ],
    },
  ],
  timing: [
    { value: "t1", label: "CRD applied → Established", layer: "api", start: 0, duration: 60 },
    { value: "t2", label: "orders saved, no operator yet", layer: "state", start: 45000, duration: 15000 },
    { value: "t3", label: "operator starts", layer: "node", start: MIN, duration: 4100 },
    { value: "t4", label: "three objects created", layer: "control", start: MIN + 4150, duration: 100 },
    { value: "t5", label: "two databases up", layer: "node", start: MIN + 4300, duration: 25800 },
    { value: "t6", label: "primary lost → Service moved", layer: "drop", start: 10 * MIN, duration: 31060 },
  ],
  timingNote: "Start-up times and the 30-second wait before a failover belong to this example. Each operator picks its own.",
  summary: {
    title: "A LOOP YOU CAN ADD",
    body: "A CRD gives the API a new kind: storage, validation, RBAC and watches, and no behavior. An operator adds the behavior with the same loop the built-in controllers run, from an ordinary Pod. It hands what it can to kinds that already work, and keeps for itself what only an expert would know. If the operator stops, everything it made keeps running, but nobody makes the next decision.",
    facts: [
      ["CRD", "the word"],
      ["CUSTOM RESOURCE", "the wish"],
      ["OPERATOR", "the loop that makes it true"],
      ["OPERATOR DOWN", "Pods run on · no failover"],
      ["NEXT", "A node goes dark"],
    ],
  },
}
