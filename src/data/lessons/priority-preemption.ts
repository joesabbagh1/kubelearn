import type { Lesson, Resource } from "../types"
import { ev, sec } from "./helpers"

const API = "kube-apiserver"
const SCHED = "kube-scheduler"
const RSC = "replicaset ctrl"
const K2 = "kubelet · node-2"
const VICTIM = "report-…-h7w2k"
const HEIR = "report-…-z6n8d"

const checkout = (sub: string, state?: Resource["state"]): Resource => ({ kind: "pod", name: "Pod checkout", sub, state })
const heir = (sub: string): Resource => ({ kind: "pod", name: `Pod ${HEIR}`, sub, state: "creating" })

export const priorityPreemption: Lesson = {
  id: "priority-preemption",
  title: "Priority and preemption",
  subtitle: "Who has to make room",
  category: "control",
  seo: {
    title: "Kubernetes priority and preemption, explained",
    description: "Why did Kubernetes kill my Pod? Watch a PriorityClass make the scheduler preempt a batch Pod: how it picks the victim, the node and the moment to bind.",
  },
  actors: ["you", "cp", "node1", "node2", "pe-class", "pe-pod", "pe-heir"],
  pods: { node1: ["other", "v1", "v1", "v2"], node2: ["other", "v1", "v2"] },
  lanes: { kubectl: "you", [API]: "API server", etcd: "etcd", [SCHED]: "scheduler", [RSC]: "controller manager", [K2]: "node-2" },
  overview: {
    body: "Both nodes are full, and the shop needs its checkout Pod now. Nothing is broken and no node is under pressure, yet a healthy batch Pod is about to be shut down. That is preemption: the scheduler makes room for a Pod that matters more. See where the number comes from, how the scheduler decides who has to go, and why the space it frees isn't taken by someone else.",
    facts: [
      ["CHECKOUT", "2 CPU · priority 100000"],
      ["BATCH", "report and mail · priority 0"],
      ["NODE-1", "0.2 CPU free of 4"],
      ["NODE-2", "0.3 CPU free of 4"],
    ],
  },
  steps: [
    {
      title: "A NUMBER WITH A NAME",
      subtitle: "a PriorityClass",
      body: "A PriorityClass gives a name to a number: shop-critical is 100000. The web Pods on both nodes already use it. The batch Pods never set one, so they have 0, the default. Alone, the number has no meaning. It only counts when Pods are compared. Yours can go up to one billion; what lies above is for the cluster's own Pods.",
      facts: [
        ["SHOP-CRITICAL", "100000"],
        ["NO CLASS", "0, unless a class is globalDefault"],
        ["YOUR MAXIMUM", "1000000000"],
        ["SYSTEM-NODE-CRITICAL", "2000001000"],
      ],
      view: "cluster",
      focus: ["you", "api", "pe-class"],
      events: [
        ev({
          id: "pe1", at: 0, src: "kubectl", dst: API, layer: "api", size: "0.4 KB", title: "LOOK AT THE CLASS", path: ["you", "api"],
          says: "You look up the class that the shop's Pods use. Its value is 100000.",
          info: "kubectl get priorityclass shop-critical -o yaml",
          res: { "pe-class": { kind: "priorityclass", name: "PriorityClass shop-critical", sub: "100000" } },
          decoded: [sec("PRIORITYCLASS", [["metadata.name", "shop-critical"], ["value", "100000", true], ["globalDefault", "false"], ["preemptionPolicy", "PreemptLowerPriority", true]])],
          note: "With preemptionPolicy: Never a Pod still goes ahead in the queue, but never pushes anyone out. That suits batch work that is important and can wait.",
        }),
      ],
    },
    {
      title: "THE NAME BECOMES A NUMBER",
      subtitle: "admission fills in spec.priority",
      body: "You apply the checkout Pod with priorityClassName: shop-critical. On the way in, the Priority admission plugin looks up the class and writes its value into spec.priority. The scheduler only reads that number. Changing or deleting the class later doesn't touch Pods that already exist.",
      facts: [
        ["YOU WRITE", "priorityClassName"],
        ["ADMISSION WRITES", "spec.priority: 100000"],
        ["UNKNOWN CLASS", "the Pod is refused"],
        ["REQUESTS", "cpu 2"],
      ],
      view: "cluster",
      focus: ["you", "api", "etcd", "pe-class", "pe-pod"],
      events: [
        ev({
          id: "pe2", at: 10000, src: "kubectl", dst: API, layer: "api", size: "0.6 KB", title: "APPLY CHECKOUT", path: ["you", "api"],
          says: "You apply the checkout Pod, which names the class.",
          info: "POST /api/v1/namespaces/default/pods",
          decoded: [sec("BODY · POD", [["metadata.name", "checkout"], ["spec.priorityClassName", "shop-critical", true], ["…requests.cpu", "2"]])],
        }),
        ev({
          id: "pe3", at: 10002, src: API, dst: API, layer: "api", size: " - ", title: "RESOLVE THE CLASS", path: ["api", "api"],
          says: "Admission looks the class up and writes the number into the Pod.",
          info: "admission plugin Priority · spec.priority=100000",
          decoded: [sec("MUTATED", [["spec.priority", "(none) → 100000", true], ["spec.preemptionPolicy", "(none) → PreemptLowerPriority", true]])],
          note: "You can't set spec.priority to something else yourself: a number that differs from the class is refused.",
        }),
        ev({
          id: "pe4", at: 10005, src: API, dst: "etcd", layer: "state", size: "1.7 KB", title: "SAVED, PENDING", path: ["api", "etcd"],
          says: "The Pod is saved, with no node yet.",
          info: "Txn put /registry/pods/default/checkout",
          res: { "pe-pod": checkout("Pending · no node", "creating") },
          decoded: [sec("SAVED POD", [["spec.priority", "100000"], ["spec.nodeName", "(empty)"], ["status.phase", "Pending"]])],
        }),
      ],
    },
    {
      title: "FIRST IN LINE, STILL NO ROOM",
      subtitle: "priority sorts the queue",
      body: "The scheduler's queue is ordered by priority, so checkout goes ahead of anything less important that is waiting. That is all priority does while there is room. But the filters treat it like any other Pod: it wants 2 CPU, node-1 has 0.2 left and node-2 has 0.3. No node fits.",
      facts: [
        ["QUEUE", "highest priority first"],
        ["NODE-1", "0.2 CPU left"],
        ["NODE-2", "0.3 CPU left"],
        ["FEASIBLE", "0 of 2"],
      ],
      view: "cluster",
      focus: ["api", "sched", "node1", "node2", "pe-pod"],
      events: [
        ev({
          id: "pe5", at: 10007, src: API, dst: SCHED, layer: "control", size: "1.9 KB", title: "FRONT OF THE QUEUE", path: ["api", "sched"],
          says: "The scheduler hears of the Pod and puts it at the front of its queue.",
          info: "WATCH ADDED Pod checkout (priority 100000)",
          decoded: [sec("ACTIVE QUEUE", [["1", "checkout · 100000", true], ["then", "anything with a lower number"], ["equal numbers", "oldest first"]])],
        }),
        ev({
          id: "pe6", at: 10008, src: SCHED, dst: SCHED, layer: "drop", size: " - ", title: "NODE-1 IS FULL", path: ["node1", "node1"],
          says: "node-1 has 0.2 CPU left, and checkout wants 2.",
          info: "NodeResourcesFit ✗ node-1 · Insufficient cpu",
          decoded: [sec("NODE-1 · REQUESTS", [["system", "0.2"], ["web ×2 (100000)", "3.0"], ["mail ×1 (0)", "0.6"], ["left of 4", "0.2", true]])],
        }),
        ev({
          id: "pe7", at: 10008, src: SCHED, dst: SCHED, layer: "drop", size: " - ", title: "NODE-2 IS FULL", path: ["node2", "node2"],
          says: "node-2 has 0.3 left. No node fits.",
          info: "NodeResourcesFit ✗ node-2 · Insufficient cpu",
          decoded: [sec("NODE-2 · REQUESTS", [["system", "0.2"], ["web ×1 (100000)", "1.5"], ["report ×1 (0)", "2.0"], ["left of 4", "0.3", true]])],
          note: "As always these are requests, not usage. The report Pod could be asleep and it would still count for 2 CPU.",
        }),
      ],
    },
    {
      title: "WHO WOULD HAVE TO GO",
      subtitle: "a rehearsal on paper",
      body: "Most Pods would now be parked. Checkout may preempt, so the scheduler asks one more question for each node: if all Pods with a lower priority were gone, would it fit? On node-1 that frees only 0.6 CPU, and the two web Pods are its equals, so they're off limits. On node-2, taking away the report Pod leaves 2.3. That's enough. All of this happens in memory, and nothing has been touched yet.",
      facts: [
        ["MAY BE REMOVED", "only strictly lower priority"],
        ["NODE-1", "0.8 CPU at best ✗"],
        ["NODE-2", "2.3 CPU without report ✓"],
        ["VICTIM", VICTIM],
      ],
      view: "cluster",
      focus: ["sched", "node1", "node2", "pe-pod"],
      events: [
        ev({
          id: "pe8", at: 10009, src: SCHED, dst: SCHED, layer: "control", size: " - ", title: "NODE-1 WOULDN'T HELP", path: ["node1", "node1"],
          says: "Without its batch Pod, mail, node-1 would have 0.8 CPU free. Still too little.",
          info: "dry run node-1 · remove mail (0) → 0.8 free ✗",
          decoded: [sec("DRY RUN · NODE-1", [["lower priority", "mail · 0.6 CPU"], ["equal priority", "web ×2 - can't be removed", true], ["free afterwards", "0.8 < 2", true]])],
        }),
        ev({
          id: "pe9", at: 10009, src: SCHED, dst: SCHED, layer: "control", size: " - ", title: "NODE-2 WOULD DO", path: ["node2", "node2"],
          says: "Without its batch Pod, report, node-2 would have 2.3 CPU free. One victim is enough.",
          info: `dry run node-2 · remove ${VICTIM} (0) → 2.3 free ✓`,
          decoded: [sec("DRY RUN · NODE-2", [["lower priority", `${VICTIM} · 2.0 CPU`, true], ["free afterwards", "2.3 ≥ 2", true], ["victims", "1"]])],
          note: "If several nodes would do, the scheduler prefers the one that breaks the fewest PodDisruptionBudgets, then the one whose most important victim matters least, then the lowest sum of priorities, then the fewest victims. A budget is a preference here, not a guarantee.",
        }),
      ],
    },
    {
      title: "THE VERDICT",
      subtitle: "a reason, a delete, a reservation",
      body: `The scheduler, which usually writes a single field, now deletes a Pod. First it marks ${VICTIM} with a DisruptionTarget condition that says why. Then it deletes it the normal way, grace period included. On checkout it writes nominatedNodeName: node-2. That isn't a binding. It tells everyone, the scheduler included, whose space this is going to be.`,
      facts: [
        ["CONDITION", "DisruptionTarget · PreemptionByScheduler"],
        ["EVENT", "Preempted"],
        ["DELETE", "graceful, like any other"],
        ["RESERVATION", "status.nominatedNodeName: node-2"],
      ],
      view: "cluster",
      focus: ["api", "sched", "node2", "pe-pod"],
      events: [
        ev({
          id: "pe10", at: 10012, src: SCHED, dst: API, layer: "api", size: "0.5 KB", title: "WRITE DOWN WHY", path: ["sched", "api"],
          says: "It writes the reason on the report Pod first.",
          info: `PATCH …/pods/${VICTIM}/status  DisruptionTarget=True`,
          decoded: [sec("STATUS PATCH", [["conditions.type", "DisruptionTarget"], ["reason", "PreemptionByScheduler", true], ["message", "default-scheduler: preempting to accommodate a higher priority pod"]])],
          note: "If a Pod of yours vanished and you wonder why, look for this condition or for a Preempted event. A drain and a node under pressure use the same condition with another reason.",
        }),
        ev({
          id: "pe11", at: 10015, src: SCHED, dst: API, layer: "drop", size: "0.2 KB", title: "DELETE THE VICTIM", path: ["sched", "api"],
          says: "Then it deletes the Pod. From this moment the Pod is Terminating.",
          info: `DELETE /api/v1/namespaces/default/pods/${VICTIM}`,
          pods: { node2: ["other", "v1", "terminating"] },
          decoded: [sec("DELETE", [["deletionTimestamp", "set", true], ["terminationGracePeriodSeconds", "30"], ["event", "Preempted by pod … on node node-2"]])],
        }),
        ev({
          id: "pe12", at: 10016, src: SCHED, dst: API, layer: "api", size: "0.4 KB", title: "NOMINATED", path: ["sched", "api"],
          says: "Checkout gets node-2 as its nominated node. It is still Pending.",
          info: "PATCH …/pods/checkout/status  nominatedNodeName=node-2",
          res: { "pe-pod": checkout("Pending · nominated node-2", "creating") },
          decoded: [sec("STATUS PATCH", [["nominatedNodeName", "node-2", true], ["PodScheduled", "False · Unschedulable"], ["spec.nodeName", "(empty)"]])],
          note: "You can see it with kubectl get pod checkout -o wide, in the column NOMINATED NODE.",
        }),
      ],
    },
    {
      title: "THE WAIT",
      subtitle: "a victim still gets its grace period",
      body: "Preemption is not instant. The report Pod gets SIGTERM and up to 30 seconds to finish, and its CPU counts as taken until it's gone. Meanwhile its ReplicaSet does its job and creates a replacement, also with priority 0. The scheduler looks at it and counts checkout as if it were already on node-2. So there is no room, and with priority 0 there is nobody to push out.",
      facts: [
        ["GRACE", "30 s, this one needs 12"],
        ["REPLACEMENT", `${HEIR} · priority 0`],
        ["NODE-2 COUNTS", "checkout as already there"],
        ["RESULT", "the replacement waits"],
      ],
      view: "cluster",
      focus: ["api", "kcm", "sched", "node2", "pe-pod", "pe-heir"],
      events: [
        ev({
          id: "pe13", at: 10030, src: API, dst: K2, layer: "node", size: "2.1 KB", title: "SIGTERM", path: ["api", "node2"],
          says: "node-2's kubelet sees the delete and asks the container to stop.",
          info: `WATCH MODIFIED ${VICTIM} (deletionTimestamp set)`,
          decoded: [sec("SHUTDOWN", [["signal", "SIGTERM"], ["grace period", "30 s"], ["its CPU request", "still counted", true]])],
        }),
        ev({
          id: "pe14", at: 10040, src: RSC, dst: API, layer: "control", size: "2.3 KB", title: "A REPLACEMENT", path: ["kcm", "api"],
          says: "The ReplicaSet is one Pod short, so its controller creates a new one.",
          info: `POST /api/v1/namespaces/default/pods  ${HEIR}`,
          res: { "pe-heir": heir("Pending · priority 0") },
          decoded: [sec("REPLICASET REPORT", [["desired", "1"], ["not terminating", "0"], ["action", "create 1", true]])],
        }),
        ev({
          id: "pe15", at: 10046, src: SCHED, dst: SCHED, layer: "drop", size: " - ", title: "THE SPACE IS TAKEN", path: ["node2", "node2"],
          says: "The replacement can't have the space either: it is being kept for checkout.",
          info: `${HEIR} · 0/2 nodes are available: 2 Insufficient cpu`,
          decoded: [sec("NODE-2, FOR A POD WITH PRIORITY 0", [["counted", "system, web, report (stopping), checkout (nominated)", true], ["lower priority Pods to remove", "none", true], ["verdict", "Pending"]])],
        }),
      ],
    },
    {
      title: "BOUND",
      subtitle: "the nominated node is tried first",
      body: "After 12 seconds the report Pod has saved its work and exits. The kubelet reports it gone, the API server removes it, and that change wakes checkout up. The scheduler tries the nominated node first, the filters pass, and it binds. Had another node become free sooner, it could have gone there instead: a nomination is no promise.",
      facts: [
        ["VICTIM GONE", "after 12 s"],
        ["FREE ON NODE-2", "2.3 CPU"],
        ["CHECKOUT", "bound, then Running"],
        ["REPORT", "0 of 1, one Pending"],
      ],
      view: "cluster",
      focus: ["api", "sched", "node2", "pe-pod", "pe-heir"],
      events: [
        ev({
          id: "pe16", at: 22000, src: K2, dst: API, layer: "node", size: "0.3 KB", title: "THE VICTIM IS GONE", path: ["node2", "api"],
          says: "The report Pod has finished and exits. Its object is removed.",
          info: `DELETE …/pods/${VICTIM}  gracePeriodSeconds=0`,
          pods: { node2: ["other", "v1"] },
          decoded: [sec("FREED", [["cpu requests on node-2", "3.7 → 1.7", true], ["left of 4", "2.3", true]])],
        }),
        ev({
          id: "pe17", at: 22006, src: API, dst: SCHED, layer: "control", size: "0.4 KB", title: "CHECKOUT WAKES UP", path: ["api", "sched"],
          says: "The scheduler hears of it and tries checkout again, node-2 first.",
          info: `WATCH DELETED ${VICTIM} → requeue checkout`,
          decoded: [sec("SCHEDULING CYCLE", [["tried first", "node-2, the nominated node", true], ["NodeResourcesFit", "✓ 2 ≤ 2.3", true]])],
        }),
        ev({
          id: "pe18", at: 22010, src: SCHED, dst: API, layer: "api", size: "0.3 KB", title: "BINDING → NODE-2", path: ["sched", "api"],
          says: "It fits, and the scheduler binds it to node-2.",
          info: "POST …/pods/checkout/binding",
          res: { "pe-pod": null },
          pods: { node2: ["other", "v1", "starting"] },
          decoded: [sec("BODY · BINDING", [["target.name", "node-2", true], ["spec.nodeName", "(empty) → node-2", true]])],
        }),
        ev({
          id: "pe19", at: 24500, src: K2, dst: API, layer: "node", size: "1.1 KB", title: "READY", path: ["node2", "api"],
          says: "Checkout is running. The report's replacement stays Pending until there is room.",
          info: "PATCH …/pods/checkout/status  Running · Ready=True",
          pods: { node2: ["other", "v1", "v1"] },
          decoded: [sec("AFTERWARDS", [["checkout", "Running on node-2", true], [HEIR, "Pending · Insufficient cpu", true], ["what helps it", "a new node, or fewer requests"]])],
          note: "With a cluster autoscaler, that Pending Pod is the signal to add a node. Some teams run low-priority placeholder Pods on purpose, so that important Pods start at once and the new node comes for the placeholders.",
        }),
      ],
    },
  ],
  timing: [
    { value: "t1", label: "applied → no node fits", layer: "drop", start: 10000, duration: 8 },
    { value: "t2", label: "dry run → victim deleted", layer: "control", start: 10009, duration: 6 },
    { value: "t3", label: "victim shuts down", layer: "node", start: 10030, duration: 11970 },
    { value: "t4", label: "freed → bound", layer: "control", start: 22000, duration: 10 },
    { value: "t5", label: "bound → Ready", layer: "node", start: 22010, duration: 2490 },
  ],
  timingNote: "The scheduler decides within milliseconds. Almost all of the wait is the victim's grace period, which can be anything up to its limit.",
  summary: {
    title: "ROOM, MADE ON PURPOSE",
    body: "Priority sorts the queue, and preemption acts on it when no node fits. The scheduler looks for a node where removing Pods of strictly lower priority is enough, deletes them gracefully, and keeps the space for the Pod it did it for. If everything is critical nothing is, so keep the high classes few, and limit who may use them with a ResourceQuota scoped to the class.",
    facts: [
      ["VICTIMS", "strictly lower priority only"],
      ["REASON ON THE POD", "DisruptionTarget · PreemptionByScheduler"],
      ["BUDGETS", "respected if possible"],
      ["OPT OUT", "preemptionPolicy: Never"],
      ["NEXT", "Why is my namespace stuck?"],
    ],
  },
}
