import type { Lesson, Resource } from "../types"
import { ev, sec } from "./helpers"

const API = "kube-apiserver"
const NSC = "namespace controller"
const GC = "garbage collector"
const PVCP = "pvc-protection controller"
const K2 = "kubelet · node-2"
const NS = "preview-42"
const FIN = "db.example.com/drop-database"
const MIN = 60_000

const ns = (sub: string, state?: Resource["state"]): Resource => ({ kind: "namespace", name: `Namespace ${NS}`, sub, state })
const db = (sub: string, state?: Resource["state"]): Resource => ({ kind: "database", name: "Database preview-db", sub, state })
const dep = (sub: string, state?: Resource["state"]): Resource => ({ kind: "deployment", name: "Deployment web", sub, state })
const rs = (sub: string, state?: Resource["state"]): Resource => ({ kind: "replicaset", name: "ReplicaSet web-…", sub, state })
const svc = (sub: string, state?: Resource["state"]): Resource => ({ kind: "service", name: "Service web", sub, state })
const pvc = (sub: string, state?: Resource["state"]): Resource => ({ kind: "pvc", name: "PVC data", sub, state })

export const stuckNamespace: Lesson = {
  id: "stuck-namespace",
  title: "Why is my namespace stuck?",
  subtitle: "Finalizers and the namespace controller",
  category: "control",
  seo: {
    title: "Kubernetes namespace stuck in Terminating",
    description: "Why a Kubernetes namespace stays Terminating: how deletion empties it, how finalizers hold objects back, how to read its conditions, and the safe way out.",
  },
  actors: ["you", "cp", "node1", "node2", "ns-preview", "web-deploy", "web-rs", "web-svc", "uploads-pvc", "preview-db"],
  pods: { node1: ["other", "other"], node2: ["other", "v1"] },
  res: {
    "ns-preview": ns("Active"),
    "web-deploy": dep("replicas 1"),
    "web-rs": rs("1 Pod"),
    "web-svc": svc("10.96.44.7:80"),
    "uploads-pvc": pvc("1Gi · Bound"),
    "preview-db": db("Ready · on db.internal"),
  },
  lanes: {
    kubectl: "you",
    [API]: "API server", etcd: "etcd",
    [NSC]: "controller manager", [GC]: "controller manager", [PVCP]: "controller manager",
    [K2]: "node-2",
  },
  overview: {
    body: "A preview environment lives in its own namespace, preview-42: a web Deployment, a Service, a volume, and a Database, a custom resource that an operator turns into a real database on a server outside the cluster. You delete the namespace. kubectl prints that it's deleted, then hangs. Ten minutes later kubectl get namespace still says Terminating. Follow what deleting a namespace actually does, why most objects go at once and two of them don't, and how to find the one that never will without leaving pieces behind.",
    facts: [
      ["NAMESPACE", `${NS} · web, a Service, a PVC, a Database`],
      ["THE OPERATOR", "db-operator · uninstalled last week"],
      ["SYMPTOM", "Terminating, for as long as you wait"],
      ["CAUSE", `one finalizer: ${FIN}`],
    ],
  },
  steps: [
    {
      title: "DELETE IS A REQUEST",
      subtitle: "a timestamp, not a removal",
      body: "kubectl delete namespace preview-42 sends one DELETE to the API server. The namespace is not removed. It carries a finalizer, kubernetes, in its spec, and an object with a finalizer can't be removed while the list isn't empty. So the API server does the only thing it may: it sets metadata.deletionTimestamp, moves the phase to Terminating, and saves that. From now on the namespace accepts no new objects. kubectl gets back the Terminating namespace, prints that it was deleted, and waits for it to really be gone.",
      facts: [
        ["REQUEST", `DELETE /api/v1/namespaces/${NS}`],
        ["SAVED", "deletionTimestamp set · phase Terminating"],
        ["HELD BY", "spec.finalizers: [kubernetes]"],
        ["KUBECTL", "waits, by default, until the object is gone"],
      ],
      view: "cluster",
      focus: ["you", "api", "etcd", "ns-preview"],
      events: [
        ev({
          id: "sn1", at: 0, src: "kubectl", dst: API, layer: "api", size: "0.3 KB", title: "DELETE THE NAMESPACE", path: ["you", "api"],
          says: "You delete the namespace.",
          info: `kubectl delete namespace ${NS}  →  DELETE /api/v1/namespaces/${NS}`,
          decoded: [sec("HTTP/2 REQUEST", [["method", "DELETE"], ["path", `/api/v1/namespaces/${NS}`], ["propagationPolicy", "Background · the default"]])],
        }),
        ev({
          id: "sn2", at: 4, src: API, dst: "etcd", layer: "state", size: "0.9 KB", title: "A TIMESTAMP, NOT A REMOVAL", path: ["api", "etcd"],
          says: "The namespace has a finalizer, so the API server only marks it for deletion.",
          info: `Txn put /registry/namespaces/${NS}`,
          res: { "ns-preview": ns("Terminating", "terminating") },
          decoded: [
            sec(`NAMESPACE ${NS.toUpperCase()}`, [["metadata.deletionTimestamp", "10:00:00", true], ["status.phase", "Active → Terminating", true], ["spec.finalizers", "[kubernetes]"]]),
            sec("THE RULE", [["finalizers not empty", "the object stays, with its deletionTimestamp"], ["finalizers empty", "the API server removes it"], ["who empties them", "whoever put each one there, when its work is done"]]),
          ],
        }),
        ev({
          id: "sn3", at: 8, src: API, dst: "kubectl", layer: "api", size: "0.8 KB", title: "DELETED, SAYS KUBECTL", path: ["api", "you"],
          says: "kubectl prints that the namespace was deleted, and waits.",
          info: `200 OK · namespace "${NS}" deleted`,
          decoded: [sec("RESPONSE", [["status", "200 OK · the object, Terminating"], ["kubectl prints", `namespace "${NS}" deleted`], ["then", "watches the namespace until it is gone · --wait=true is the default"]])],
          note: "The message is written when the request is accepted, not when the object is gone. For anything with a finalizer, the two can be far apart.",
        }),
      ],
    },
    {
      title: "EMPTYING IT",
      subtitle: "the namespace controller deletes every kind",
      body: "The kubernetes finalizer belongs to the namespace controller, one of the loops in the controller manager. Its watch delivers the Terminating namespace. It asks the API server which namespaced kinds exist, built-in and custom, and for each one deletes everything in preview-42: Deployments, ReplicaSets, Pods, Services, EndpointSlices, PVCs, ConfigMaps, ServiceAccounts, Databases. Only when every list comes back empty will it take its own finalizer off the namespace. The garbage collector joins in: it sees the Deployment go, and deletes what the Deployment owned, which the namespace controller was about to delete anyway.",
      facts: [
        ["CONTROLLER", "namespace · in kube-controller-manager"],
        ["FIRST", "discovery: every namespaced kind, custom ones too"],
        ["THEN", "one DELETE per kind, for the whole namespace"],
        ["ALSO", "the garbage collector, following ownerReferences"],
      ],
      view: "cluster",
      focus: ["api", "kcm", "ns-preview", "web-deploy", "web-rs", "web-svc", "uploads-pvc", "preview-db"],
      events: [
        ev({
          id: "sn4", at: 30, src: API, dst: NSC, layer: "control", size: "0.9 KB", title: "WATCH: TERMINATING", path: ["api", "kcm"],
          says: "The namespace controller's watch delivers the namespace, now with a deletionTimestamp.",
          info: `WATCH MODIFIED Namespace ${NS}`,
          decoded: [sec("WHAT IT SEES", [["deletionTimestamp", "set", true], ["spec.finalizers", "[kubernetes] · its own"], ["its job", "empty the namespace, then remove that finalizer"]])],
        }),
        ev({
          id: "sn5", at: 60, src: NSC, dst: API, layer: "api", size: "38 KB", title: "WHICH KINDS EXIST?", path: ["kcm", "api"],
          says: "It asks the API server for every namespaced kind it serves, custom resources included.",
          info: "GET /api · GET /apis  (discovery)",
          decoded: [
            sec("DISCOVERY", [["built-in", "pods, services, deployments, replicasets, persistentvolumeclaims, configmaps, … · 40 kinds"], ["custom", "databases.db.example.com · from a CRD, still installed", true], ["kept", "those that are namespaced and can be deleted"]]),
            sec("IF A GROUP CAN'T BE READ", [["e.g.", "metrics.k8s.io, with metrics-server down"], ["condition", "NamespaceDeletionDiscoveryFailure"], ["result", "the controller won't finish: it can't prove the namespace is empty"]]),
          ],
        }),
        ev({
          id: "sn6", at: 120, src: NSC, dst: API, layer: "api", size: "4.2 KB", title: "DELETE EVERY KIND", path: ["kcm", "api"],
          says: "It deletes everything of every kind in the namespace, one request per kind.",
          info: `DELETE /apis/apps/v1/namespaces/${NS}/deployments · …/replicasets · /api/v1/…/pods · … · /apis/db.example.com/v1/…/databases`,
          res: {
            "web-deploy": dep("deleting", "terminating"),
            "web-rs": rs("deleting", "terminating"),
            "web-svc": svc("deleting", "terminating"),
            "uploads-pvc": pvc("deleting", "terminating"),
            "preview-db": db("deleting", "terminating"),
          },
          decoded: [
            sec("ONE DELETECOLLECTION PER KIND", [["deployments · replicasets · pods", "3 objects"], ["services · endpointslices", "2"], ["persistentvolumeclaims", "1"], ["configmaps · serviceaccounts", "kube-root-ca.crt · default"], ["databases.db.example.com", "1", true]]),
            sec("EACH OBJECT", [["no finalizers", "removed at once"], ["finalizers", "marked with a deletionTimestamp, and left"]]),
          ],
        }),
        ev({
          id: "sn7", at: 140, src: GC, dst: API, layer: "control", size: "0.6 KB", title: "THE OWNED, TOO", path: ["kcm", "api"],
          says: "The garbage collector sees the Deployment go, and deletes what it owned.",
          info: `DELETE replicaset web-… · ownerReferences → Deployment web`,
          decoded: [sec("GARBAGE COLLECTOR", [["follows", "metadata.ownerReferences, from the owned to the owner"], ["owner gone", "Deployment web → its ReplicaSet → its Pod"], ["here", "a second hand on the same objects · whoever is first wins, and the other gets a 404"]])],
          note: "Outside a namespace deletion, this is how kubectl delete deployment cleans up. With --cascade=foreground the Deployment would wait, with a foregroundDeletion finalizer, until everything it owns is gone.",
        }),
      ],
    },
    {
      title: "FINALIZERS HOLD THINGS UP",
      subtitle: "most go at once, two wait",
      body: "Objects with no finalizers vanish as soon as they are deleted: the Deployment, the ReplicaSet, the Service. Two don't. The Pod has a grace period: the kubelet on node-2 sends its container SIGTERM, waits until it exits, and only then deletes the Pod for good. The PVC carries kubernetes.io/pvc-protection, put there so a volume can't disappear from under a Pod that is still using it. The pvc-protection controller sees the Pod is gone, takes its finalizer off, and the PVC goes, taking its disk with it. Every finalizer is like that: one controller's promise to do something before the object may go.",
      facts: [
        ["GONE AT ONCE", "Deployment · ReplicaSet · Service"],
        ["POD", "grace period · 30 s at most · deleted by the kubelet"],
        ["PVC", "kubernetes.io/pvc-protection · until no Pod mounts it"],
        ["THE PATTERN", "whoever added a finalizer removes it"],
      ],
      view: "cluster",
      focus: ["api", "etcd", "kcm", "node2", "web-deploy", "web-rs", "web-svc", "uploads-pvc"],
      events: [
        ev({
          id: "sn8", at: 200, src: API, dst: "etcd", layer: "state", size: "0.4 KB", title: "NO FINALIZERS, NO WAIT", path: ["api", "etcd"],
          says: "The Deployment, the ReplicaSet and the Service have no finalizers, so they are removed outright.",
          info: `Txn delete /registry/deployments/${NS}/web · …/replicasets/… · …/services/specs/${NS}/web`,
          res: { "web-deploy": null, "web-rs": null, "web-svc": null },
          decoded: [sec("REMOVED", [["Deployment web", "metadata.finalizers: none", true], ["ReplicaSet web-…", "none"], ["Service web", "none"]])],
        }),
        ev({
          id: "sn9", at: 240, src: API, dst: K2, layer: "control", size: "3.1 KB", title: "STOP THE POD", path: ["api", "node2"],
          says: "The Pod has a grace period. The kubelet on node-2 sees its deletionTimestamp and stops its container.",
          info: "WATCH MODIFIED Pod web-… · deletionGracePeriodSeconds 30",
          pods: { node2: ["other", "terminating"] },
          decoded: [sec("POD", [["deletionTimestamp", "now + 30 s", true], ["kubelet", "SIGTERM to the container, SIGKILL if it outlasts the grace"], ["volumes", "data is still mounted"]])],
        }),
        ev({
          id: "sn10", at: 3300, src: K2, dst: API, layer: "api", size: "0.3 KB", title: "POD GONE", path: ["node2", "api"],
          says: "The container exited after 3 seconds. The kubelet unmounts the volume and deletes the Pod for good.",
          info: "DELETE /api/v1/namespaces/preview-42/pods/web-…  gracePeriodSeconds=0",
          pods: { node2: ["other"] },
          decoded: [sec("KUBELET", [["container", "exited 0 after SIGTERM · 3.0 s"], ["volume data", "unmounted from node-2", true], ["then", "the final delete, with no grace left"]])],
        }),
        ev({
          id: "sn11", at: 3400, src: PVCP, dst: API, layer: "api", size: "0.5 KB", title: "PVC RELEASED", path: ["kcm", "api"],
          says: "No Pod uses the PVC now, so the pvc-protection controller takes its finalizer off, and the PVC goes.",
          info: "PATCH /api/v1/namespaces/preview-42/persistentvolumeclaims/data · finalizers [] ",
          res: { "uploads-pvc": null },
          decoded: [
            sec("PVC DATA", [["finalizers", "[kubernetes.io/pvc-protection] → []", true], ["Pods using it", "none, as of the last check"], ["then", "removed by the API server"]]),
            sec("ITS VOLUME", [["PV pvc-8c1f…", "reclaimPolicy Delete · the cloud disk is deleted too"], ["the PV's own finalizer", "kubernetes.io/pv-protection, the same idea"]]),
          ],
        }),
      ],
    },
    {
      title: "ONE THING STAYS",
      subtitle: "a finalizer nobody will remove",
      body: "The Database is still there. It got its deletionTimestamp with everything else, but it carries db.example.com/drop-database, the db-operator's finalizer: the operator's promise to drop the real database on db.internal before letting the object go. The operator was uninstalled last week. Its Deployment is gone, its CRD was left behind, and nothing in the cluster will ever remove that finalizer. The namespace controller lists the namespace again, finds one object left, writes that into the namespace's status, and tries again later. kubectl delete is still waiting on your laptop.",
      facts: [
        ["LEFT", "databases.db.example.com/preview-db"],
        ["ITS FINALIZER", FIN],
        ["ITS CONTROLLER", "db-operator · uninstalled, CRD kept"],
        ["NAMESPACE", "Terminating · retried, waiting longer each time"],
      ],
      view: "cluster",
      focus: ["api", "kcm", "ns-preview", "preview-db"],
      events: [
        ev({
          id: "sn12", at: 3500, src: NSC, dst: API, layer: "api", size: "1.2 KB", title: "ANYTHING LEFT?", path: ["kcm", "api"],
          says: "The namespace controller lists every kind again. One Database is left, with a finalizer.",
          info: `GET /apis/db.example.com/v1/namespaces/${NS}/databases`,
          res: { "preview-db": db("Terminating · finalizer") },
          decoded: [
            sec("DATABASE PREVIEW-DB", [["metadata.deletionTimestamp", "10:00:00"], ["metadata.finalizers", `[${FIN}]`, true], ["status", "Ready · last written by the operator a week ago"]]),
            sec("WHO WOULD REMOVE IT", [["db-operator", "Deployment deleted with its Helm release · 0 Pods"], ["its CRD", "kept: Helm doesn't delete CRDs on uninstall"]]),
          ],
        }),
        ev({
          id: "sn13", at: 3600, src: NSC, dst: API, layer: "api", size: "1.0 KB", title: "WRITE WHY", path: ["kcm", "api"],
          says: "It writes what is left, and why, into the namespace's status. Then it waits and tries again.",
          info: `PUT /api/v1/namespaces/${NS}/status`,
          res: { "ns-preview": ns("Terminating · 1 left", "terminating") },
          decoded: [
            sec("STATUS.CONDITIONS", [["NamespaceContentRemaining", "True · Some resources are remaining: databases.db.example.com has 1 resource instances", true], ["NamespaceFinalizersRemaining", `True · Some content in the namespace has finalizers remaining: ${FIN} in 1 resource instances`, true], ["NamespaceDeletionDiscoveryFailure", "False · all resources successfully discovered"]]),
            sec("THEN", [["requeue", "with a growing wait"], ["spec.finalizers", "[kubernetes] · stays"]]),
          ],
        }),
        ev({
          id: "sn14", at: 10 * MIN, src: NSC, dst: API, layer: "api", size: "1.2 KB", title: "TEN MINUTES ON", path: ["kcm", "api"],
          says: "Ten minutes later it is the same answer. It will be the same answer in a year.",
          info: `GET …/databases  →  1 item · preview-db`,
          decoded: [sec("STILL", [["Database preview-db", "Terminating"], ["namespace", "Terminating"], ["kubectl delete", "still waiting, or long since interrupted"]])],
        }),
      ],
    },
    {
      title: "READ THE NAMESPACE",
      subtitle: "it already says what's wrong",
      body: "The way in is the namespace's own status. kubectl get namespace -o yaml shows the conditions the controller wrote: which kinds are left, and which finalizers are holding them. Then find the objects themselves. kubectl get all doesn't list custom resources, so ask for every namespaced kind that can be listed. That turns up preview-db, with its deletionTimestamp and its finalizer. The last question is the one that matters: is the controller that owns this finalizer running? Here it isn't.",
      facts: [
        ["1", `kubectl get namespace ${NS} -o yaml · read status.conditions`],
        ["2", "kubectl api-resources --verbs=list --namespaced -o name"],
        ["3", "kubectl get <each> -n preview-42 · finds preview-db"],
        ["4", "is its controller running? db-operator: no"],
      ],
      view: "cluster",
      focus: ["you", "api", "ns-preview", "preview-db"],
      events: [
        ev({
          id: "sn15", at: 12 * MIN, src: "kubectl", dst: API, layer: "api", size: "1.4 KB", title: "THE CONDITIONS", path: ["you", "api"],
          says: "You read the namespace. Its conditions name the kind that is left and the finalizer holding it.",
          info: `kubectl get namespace ${NS} -o yaml`,
          decoded: [sec("STATUS", [["phase", "Terminating"], ["NamespaceContentRemaining", "databases.db.example.com has 1 resource instances", true], ["NamespaceFinalizersRemaining", `${FIN} in 1 resource instances`, true]])],
        }),
        ev({
          id: "sn16", at: 12 * MIN + 2000, src: "kubectl", dst: API, layer: "api", size: "2.6 KB", title: "FIND THE OBJECT", path: ["you", "api"],
          says: "You list every namespaced kind, and find the Database with its finalizer.",
          info: `kubectl api-resources --verbs=list --namespaced -o name | xargs -n 1 kubectl get -n ${NS} --ignore-not-found`,
          decoded: [
            sec("FOUND", [["databases.db.example.com/preview-db", "deletionTimestamp 10:00:00", true], ["finalizers", `[${FIN}]`]]),
            sec("WHY NOT KUBECTL GET ALL", [["all", "a short list of built-in kinds"], ["custom resources", "never in it"]]),
          ],
        }),
        ev({
          id: "sn17", at: 12 * MIN + 4000, src: "kubectl", dst: API, layer: "api", size: "0.2 KB", title: "WHO OWNS THE FINALIZER?", path: ["you", "api"],
          says: "You look for the operator. It isn't there.",
          info: "kubectl get deployments -A -l app.kubernetes.io/name=db-operator  →  No resources found",
          decoded: [sec("ANSWER", [["db-operator", "not running anywhere", true], ["so", "the finalizer will never be removed for you"], ["the real database", "checked on db.internal: preview_42 was dropped by the nightly cleanup"]])],
        }),
      ],
    },
    {
      title: "THE WAY OUT",
      subtitle: "fix the object, not the namespace",
      body: "There are two honest ways out. Reinstall the operator, and it does what its finalizer promised: drops the database, removes the finalizer. Or, if what the finalizer guards is already taken care of, and here the database on db.internal is gone already, take the finalizer off the Database yourself. The Database has a deletionTimestamp and now no finalizers, so the API server removes it. On its next pass the namespace controller finds nothing left, removes its own kubernetes finalizer through the namespace's finalize subresource, and the namespace is gone. Don't do the shortcut found on the internet, emptying the namespace's finalizers by hand: the namespace disappears, but the Database stays in etcd, and comes back the day someone creates a namespace called preview-42 again.",
      facts: [
        ["BEST", "reinstall the operator · let it do its cleanup"],
        ["OR", "remove the Database's finalizer, once its job is done"],
        ["THEN", "the namespace controller finishes by itself"],
        ["NOT", "PUT /finalize with [] on the namespace · leaves objects in etcd"],
      ],
      view: "cluster",
      focus: ["you", "api", "etcd", "kcm", "ns-preview", "preview-db"],
      events: [
        ev({
          id: "sn18", at: 14 * MIN, src: "kubectl", dst: API, layer: "api", size: "0.3 KB", title: "REMOVE THE FINALIZER", path: ["you", "api"],
          says: "The database is already dropped, so you remove the Database's finalizer yourself.",
          info: `kubectl patch database preview-db -n ${NS} --type=merge -p '{"metadata":{"finalizers":null}}'`,
          decoded: [sec("MERGE PATCH", [["metadata.finalizers", `[${FIN}] → null`, true], ["allowed on", "an object being deleted: finalizers can be removed, not added"], ["first", "be sure the work it guards is done · here, the database on db.internal"]])],
        }),
        ev({
          id: "sn19", at: 14 * MIN + 5, src: API, dst: "etcd", layer: "state", size: "0.3 KB", title: "NOW IT CAN GO", path: ["api", "etcd"],
          says: "With a deletionTimestamp and no finalizers left, the API server removes the Database.",
          info: `Txn delete /registry/db.example.com/databases/${NS}/preview-db`,
          res: { "preview-db": null },
          decoded: [sec("DATABASE PREVIEW-DB", [["deletionTimestamp", "set"], ["finalizers", "[]"], ["so", "removed", true]])],
        }),
        ev({
          id: "sn20", at: 14 * MIN + 2000, src: NSC, dst: API, layer: "api", size: "0.5 KB", title: "EMPTY: FINALIZE", path: ["kcm", "api"],
          says: "On its next pass the namespace controller finds nothing left, and removes its own finalizer.",
          info: `PUT /api/v1/namespaces/${NS}/finalize · spec.finalizers []`,
          res: { "ns-preview": null },
          decoded: [
            sec("NAMESPACE CONTROLLER", [["every kind", "listed · 0 objects"], ["spec.finalizers", "[kubernetes] → []", true], ["then", "the API server removes the namespace"]]),
            sec("THE SHORTCUT, AND WHY NOT", [["the same PUT, by hand, before this point", "removes the namespace with objects still in it"], ["those objects", "stay in etcd, out of sight"], ["a new namespace preview-42", "finds them again"]]),
          ],
        }),
        ev({
          id: "sn21", at: 14 * MIN + 2100, src: API, dst: "kubectl", layer: "api", size: "0.2 KB", title: "REALLY DELETED", path: ["api", "you"],
          says: "The namespace is gone. kubectl get namespace no longer lists it.",
          info: `WATCH DELETED Namespace ${NS}  ·  kubectl get ns ${NS} → NotFound`,
          decoded: [sec("FROM DELETE TO GONE", [["asked", "10:00:00"], ["gone", "10:14:02", true], ["held up by", "one finalizer, whose controller had left"]])],
        }),
      ],
    },
  ],
  timing: [
    { value: "t1", label: "delete accepted", layer: "api", start: 0, duration: 8 },
    { value: "t2", label: "objects without finalizers gone", layer: "control", start: 30, duration: 170 },
    { value: "t3", label: "Pod's grace period, then the PVC", layer: "node", start: 240, duration: 3160 },
    { value: "t4", label: "stuck on the Database's finalizer", layer: "drop", start: 3500, duration: 14 * MIN - 3500 },
  ],
  timingNote: "Times from one illustrative run. The wait in the last bar has no end of its own: it lasts until someone removes the finalizer.",
  summary: {
    title: "DELETION IS A PROCESS",
    body: "Deleting an object with finalizers only marks it. Each finalizer is one controller's promise to do something first, and the object goes when the last promise is kept. A namespace is the biggest example: its own finalizer belongs to the namespace controller, which deletes every kind inside it and waits for each of those to clear its own finalizers. So a namespace stuck Terminating is almost never about the namespace. Its conditions name the kind and the finalizer, and the fix is on that object: bring its controller back, or, when the work is already done, remove the finalizer yourself. Never empty the namespace's own finalizers to make it go away.",
    facts: [
      ["THE RULE", "deletionTimestamp + finalizers → stays · none left → removed"],
      ["NAMESPACE", "its finalizer waits for everything inside"],
      ["DIAGNOSE", "status.conditions · then every namespaced kind"],
      ["NEXT", "Reconcile loops"],
    ],
  },
}
