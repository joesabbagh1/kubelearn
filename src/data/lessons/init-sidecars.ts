import type { Lesson } from "../types"
import { ev, sec } from "./helpers"

const API = "kube-apiserver"
const KUBELET = "kubelet · node-2"
const CRI = "containerd"
const POD = "orders-7d4b9c6f5-r7k2m"
const DB = "db"

export const initSidecars: Lesson = {
  id: "init-sidecars",
  title: "Init containers and sidecars",
  subtitle: "Who starts first, who stops last",
  category: "node",
  seo: {
    title: "Kubernetes init containers and sidecars",
    description: "How the kubelet starts a Pod's containers in order: init containers one by one, a native sidecar that stays, then the app, and the reverse at shutdown.",
  },
  actors: ["you", "cp", "node1", "node2"],
  opens: { node2: "initpod" },
  pods: { node1: ["other", "v1"], node2: ["other", "v1", "v1"] },
  lanes: {
    "wait-for-db": "containers", migrate: "containers", "log-shipper": "containers", orders: "containers",
  },
  overview: {
    body: "The containers in a Pod don't all start at once. Some have to run first: wait for a database, apply a migration, fetch a file. Some have to run beside the app for its whole life, like a log shipper or a proxy. Follow one Pod on node-2 as the kubelet starts it. Two init containers run in turn, and the Pod waits for each to finish. A native sidecar starts before the app and stays beside it. Then the app starts. At shutdown, the same order runs backwards.",
    facts: [
      ["INIT CONTAINERS", "one at a time, each to completion"],
      ["NATIVE SIDECAR", "an init container with restartPolicy: Always"],
      ["APP", "starts last · stops first"],
      ["SINCE", "native sidecars are stable in Kubernetes 1.33"],
    ],
  },
  steps: [
    {
      title: "A POD WITH FOUR CONTAINERS",
      subtitle: "three listed as init containers",
      body: "You deploy orders, a new app. Its Pod template lists three initContainers and one container. wait-for-db and migrate are classic init containers: each runs once and must exit 0. log-shipper is also listed with the init containers, but it has restartPolicy: Always, which makes it a sidecar. The scheduler adds up what the Pod needs, places it on node-2, and from there it's the kubelet's job.",
      facts: [
        ["INITCONTAINERS", "wait-for-db · migrate · log-shipper"],
        ["CONTAINERS", "orders"],
        ["SIDECAR", "log-shipper · restartPolicy: Always"],
        ["SCHEDULED TO", "node-2"],
      ],
      view: "cluster",
      focus: ["you", "api", "sched", "kcm", "node2"],
      events: [
        ev({
          id: "is1", at: 0, src: "kubectl", dst: API, layer: "api", size: "2.6 KB", title: "DEPLOY ORDERS", path: ["you", "api"],
          says: "You apply a Deployment whose Pod has three init containers and one app container.",
          info: "POST /apis/apps/v1/namespaces/default/deployments",
          decoded: [
            sec("SPEC.TEMPLATE.SPEC.INITCONTAINERS", [["[0] wait-for-db", "busybox · until nc -z db 5432; do sleep 2; done"], ["[1] migrate", "orders:2.4.0 · ./orders migrate up"], ["[2] log-shipper", "fluent-bit:4.0 · restartPolicy: Always", true]]),
            sec("SPEC.TEMPLATE.SPEC.CONTAINERS", [["[0] orders", "orders:2.4.0 · :8080 · writes /var/log/app/orders.log"]]),
            sec("VOLUMES", [["app-logs", "emptyDir · mounted by orders and log-shipper"]]),
          ],
        }),
        ev({
          id: "is2", at: 300, src: "replicaset ctrl", dst: API, layer: "api", size: "3.1 KB", title: "THE POD", path: ["kcm", "api"],
          says: "The ReplicaSet controller creates the Pod.",
          info: `POST /api/v1/namespaces/default/pods  ${POD}`,
          decoded: [sec("POD", [["status.phase", "Pending"], ["init containers", "3 · in the order listed"], ["containers", "1"]])],
        }),
        ev({
          id: "is3", at: 420, src: "kube-scheduler", dst: API, layer: "control", size: "0.4 KB", title: "TO NODE-2", path: ["sched", "api"],
          says: "The scheduler places it on node-2, counting the sidecar's requests along with the app's.",
          info: `POST pods/${POD}/binding · node-2`,
          decoded: [sec("REQUESTS", [["orders", "cpu 250m · memory 256Mi"], ["log-shipper", "cpu 50m · memory 64Mi · runs the whole time, so it's added", true], ["wait-for-db · migrate", "run before, so only the largest counts if it's bigger"], ["Pod needs", "cpu 300m · memory 320Mi"]])],
          note: "Init containers that exit never run at the same time as the app, so the scheduler only needs room for the larger of the two. A sidecar runs beside the app, so its requests are added.",
        }),
        ev({
          id: "is4", at: 520, src: API, dst: KUBELET, layer: "node", size: "3.4 KB", title: "THE KUBELET HEARS", path: ["api", "node2"],
          says: "node-2's kubelet sees a Pod bound to it, and starts it.",
          info: `WATCH ADDED Pod ${POD} · nodeName node-2`,
          pods: { node2: ["other", "v1", "v1", "starting"] },
          decoded: [sec("KUBECTL GET POD", [["STATUS", "Init:0/3"], ["READY", "0/2 · orders and log-shipper count"]])],
        }),
      ],
    },
    {
      title: "ONE AT A TIME",
      subtitle: "the first init container",
      body: "Inside node-2. The kubelet has containerd create the Pod's sandbox, with its network namespace and the pause process. Then it starts the first init container, and only that one. wait-for-db tries the database's port every two seconds. The database is still coming up, so the first tries are refused. After eight seconds the port answers, the loop ends, and the container exits 0. Only now does the kubelet consider the next one.",
      facts: [
        ["SANDBOX", "network namespace · pause · Pod IP 10.244.2.31"],
        ["RUNS", "wait-for-db, alone"],
        ["REFUSED", "4 tries, 2 s apart"],
        ["EXIT", "0 · Init:1/3"],
      ],
      view: "initpod",
      focus: ["ip.api", "ip.kubelet", "ip.cri", "ip.wait", "ip.db"],
      events: [
        ev({
          id: "is5", at: 600, src: KUBELET, dst: CRI, layer: "node", size: "1.2 KB", title: "A SANDBOX FIRST", path: ["ip.kubelet", "ip.cri"],
          says: "The kubelet asks containerd for the Pod's sandbox: its network namespace, before any container.",
          info: "gRPC RuntimeService/RunPodSandbox",
          decoded: [sec("SANDBOX", [["pause", "holds the namespaces open"], ["CNI", "Pod IP 10.244.2.31"], ["volumes", "app-logs, an empty directory"]])],
        }),
        ev({
          id: "is6", at: 900, src: CRI, dst: "wait-for-db", layer: "node", size: " - ", title: "START INIT 1", path: ["ip.cri", "ip.wait"],
          says: "containerd starts wait-for-db. Nothing else in the Pod is running.",
          info: "CreateContainer · StartContainer  wait-for-db",
          decoded: [sec("ORDER", [["now", "wait-for-db", true], ["waiting", "migrate · log-shipper · orders"], ["rule", "the next init container starts when this one exits 0"]])],
        }),
        ev({
          id: "is7", at: 1000, src: "wait-for-db", dst: DB, layer: "drop", size: "74 B", title: "REFUSED", path: ["ip.wait", "ip.db"],
          says: "The database isn't listening yet. The connection is refused, and the loop sleeps two seconds.",
          info: "nc -z db 5432 → connection refused",
          decoded: [sec("TRY 1", [["db", "10.96.40.12:5432 → a Postgres Pod still starting"], ["result", "RST · refused", true], ["loop", "sleep 2, try again"]])],
          note: "The init container fails nothing here: the loop is inside it. If it exited non-zero instead, the kubelet would restart it, with a growing wait.",
        }),
        ev({
          id: "is8", at: 9000, src: "wait-for-db", dst: DB, layer: "net", size: "74 B", title: "IT ANSWERS", path: ["ip.wait", "ip.db"],
          says: "On the fifth try the port answers.",
          info: "nc -z db 5432 → open",
          decoded: [sec("TRY 5", [["SYN · SYN-ACK", "open", true], ["loop", "ends"]])],
        }),
        ev({
          id: "is9", at: 9050, src: "wait-for-db", dst: CRI, layer: "node", size: " - ", title: "EXIT 0", path: ["ip.wait", "ip.cri"],
          says: "wait-for-db exits 0. containerd tells the kubelet.",
          info: "container wait-for-db · exited · code 0",
          decoded: [sec("STATE", [["wait-for-db", "Terminated · Completed · exit 0", true], ["it never runs again", "unless the whole Pod sandbox is recreated"]])],
        }),
        ev({
          id: "is10", at: 9150, src: KUBELET, dst: API, layer: "api", size: "1.1 KB", title: "INIT:1/3", path: ["ip.kubelet", "ip.api"],
          says: "The kubelet reports progress. kubectl get pod now shows Init:1/3.",
          info: `PATCH pods/${POD}/status`,
          decoded: [sec("STATUS.INITCONTAINERSTATUSES", [["wait-for-db", "terminated · Completed", true], ["migrate", "waiting · PodInitializing"], ["log-shipper", "waiting"]])],
        }),
      ],
    },
    {
      title: "AN INIT CONTAINER FAILS",
      subtitle: "restarted until it works",
      body: "migrate starts next. The port is open, but Postgres is still replaying its log and refuses logins, so migrate exits 1. An init container that fails is run again, after a back-off that starts at 10 seconds and doubles. Nothing after it starts in the meantime: the Pod shows Init:Error, then Init:CrashLoopBackOff if it keeps failing. On the second try the database is ready, the migration applies, and migrate exits 0. Since it can run twice, it has to be safe to run twice.",
      facts: [
        ["TRY 1", "exit 1 · the database system is starting up"],
        ["BACK-OFF", "10 s · doubling · up to 5 min"],
        ["TRY 2", "migration 0042 applied · exit 0"],
        ["MUST BE", "idempotent: safe to run again"],
      ],
      view: "initpod",
      focus: ["ip.api", "ip.kubelet", "ip.cri", "ip.migrate", "ip.db"],
      events: [
        ev({
          id: "is11", at: 9250, src: CRI, dst: "migrate", layer: "node", size: " - ", title: "START INIT 2", path: ["ip.cri", "ip.migrate"],
          says: "With wait-for-db done, containerd starts migrate.",
          info: "CreateContainer · StartContainer  migrate",
          decoded: [sec("ORDER", [["done", "wait-for-db"], ["now", "migrate", true], ["waiting", "log-shipper · orders"]])],
        }),
        ev({
          id: "is12", at: 9700, src: "migrate", dst: DB, layer: "drop", size: "0.2 KB", title: "NOT YET", path: ["ip.migrate", "ip.db"],
          says: "The port is open, but Postgres refuses logins while it's still recovering. migrate exits 1.",
          info: "FATAL: the database system is starting up → exit 1",
          decoded: [sec("MIGRATE", [["connect", "TCP ok"], ["login", "FATAL 57P03 · the database system is starting up", true], ["exit", "1"]])],
          note: "This is why a port check isn't a readiness check. A loop that logs in would have waited here too.",
        }),
        ev({
          id: "is13", at: 9800, src: KUBELET, dst: API, layer: "drop", size: "1.0 KB", title: "INIT:ERROR", path: ["ip.kubelet", "ip.api"],
          says: "The kubelet records the failure and waits 10 seconds before trying again.",
          info: `PATCH pods/${POD}/status · Init:Error`,
          decoded: [sec("MIGRATE", [["lastState", "terminated · Error · exit 1", true], ["restartCount", "1"], ["next try", "in 10 s · then 20, 40, … up to 5 min"]])],
          note: "The Pod's restartPolicy decides this. Pods from a Deployment always have Always, so init containers are retried. With Never, one failure fails the whole Pod.",
        }),
        ev({
          id: "is14", at: 19800, src: CRI, dst: "migrate", layer: "node", size: " - ", title: "TRY AGAIN", path: ["ip.cri", "ip.migrate"],
          says: "Ten seconds later, migrate starts again from the beginning.",
          info: "StartContainer  migrate · attempt 2",
          decoded: [sec("ATTEMPT 2", [["same image, same command", "a fresh container"], ["wait-for-db", "not run again: it already succeeded"]])],
        }),
        ev({
          id: "is15", at: 26000, src: "migrate", dst: CRI, layer: "node", size: " - ", title: "MIGRATED", path: ["ip.migrate", "ip.cri"],
          says: "This time it logs in, applies migration 0042, and exits 0.",
          info: "applied 0042_add_order_status · exit 0",
          decoded: [sec("MIGRATE", [["applied", "0042_add_order_status", true], ["already applied", "0001–0041 · skipped, checked in schema_migrations"], ["exit", "0"]])],
        }),
        ev({
          id: "is16", at: 26100, src: KUBELET, dst: API, layer: "api", size: "1.1 KB", title: "INIT:2/3", path: ["ip.kubelet", "ip.api"],
          says: "Two of three init containers are done.",
          info: `PATCH pods/${POD}/status · Init:2/3`,
          decoded: [sec("STATUS.INITCONTAINERSTATUSES", [["wait-for-db", "Completed"], ["migrate", "Completed · restartCount 1", true], ["log-shipper", "waiting"]])],
        }),
      ],
    },
    {
      title: "A SIDECAR THAT STAYS",
      subtitle: "started, not finished",
      body: "The third init container is log-shipper, and its restartPolicy: Always changes the rule. The kubelet starts it and waits only until it has started, not until it exits. It will never exit on its own. Then the app container, orders, starts. Both mount the same emptyDir: orders writes its log file there, and log-shipper reads the file and sends each line on. Because the sidecar started first, the app's first lines are not lost.",
      facts: [
        ["LOG-SHIPPER", "started · stays running"],
        ["THE KUBELET WAITS FOR", "started, or its startupProbe if it has one"],
        ["THEN", "orders, the app"],
        ["SHARED", "/var/log/app · emptyDir"],
      ],
      view: "initpod",
      focus: ["ip.kubelet", "ip.cri", "ip.side", "ip.web", "ip.logs"],
      events: [
        ev({
          id: "is17", at: 26200, src: CRI, dst: "log-shipper", layer: "node", size: " - ", title: "START THE SIDECAR", path: ["ip.cri", "ip.side"],
          says: "containerd starts log-shipper, the third init container.",
          info: "CreateContainer · StartContainer  log-shipper",
          decoded: [sec("INITCONTAINERS[2]", [["restartPolicy", "Always", true], ["means", "a sidecar: started in order, then left running"], ["startupProbe", "none · started is enough"]])],
        }),
        ev({
          id: "is18", at: 26600, src: "log-shipper", dst: CRI, layer: "node", size: " - ", title: "STARTED, NOT FINISHED", path: ["ip.side", "ip.cri"],
          says: "It's running. For a sidecar, that's all the kubelet waits for.",
          info: "container log-shipper · running",
          decoded: [sec("THE DIFFERENCE", [["init container", "wait until it exits 0"], ["sidecar", "wait until it has started", true], ["Pod status", "Init:3/3 → PodInitializing"]])],
          note: "Before Kubernetes 1.29, a sidecar was just a second container. The app and the sidecar started together in no set order, so a proxy or log shipper could miss the start.",
        }),
        ev({
          id: "is19", at: 26700, src: CRI, dst: "orders", layer: "node", size: " - ", title: "NOW THE APP", path: ["ip.cri", "ip.web"],
          says: "Every init container has finished or started. containerd starts orders.",
          info: "CreateContainer · StartContainer  orders",
          decoded: [sec("ORDER", [["wait-for-db · migrate", "completed"], ["log-shipper", "running", true], ["orders", "starting", true]])],
        }),
        ev({
          id: "is20", at: 28000, src: "orders", dst: "app-logs", layer: "state", size: "0.2 KB", title: "THE APP LOGS", path: ["ip.web", "ip.logs"],
          says: "orders writes its first log line to the shared volume.",
          info: "/var/log/app/orders.log · listening on :8080",
          decoded: [sec("WRITE", [["file", "/var/log/app/orders.log"], ["volume", "app-logs · emptyDir on node-2's disk"]])],
        }),
        ev({
          id: "is21", at: 28200, src: "log-shipper", dst: "app-logs", layer: "state", size: "0.2 KB", title: "THE SIDECAR READS", path: ["ip.side", "ip.logs"],
          says: "log-shipper, already running, tails the same file and sends each line on.",
          info: "tail /var/log/app/orders.log → forward",
          decoded: [sec("LOG-SHIPPER", [["reads", "/var/log/app/*.log", true], ["first line", "not missed: it was running before orders started"]])],
        }),
      ],
    },
    {
      title: "SIDE BY SIDE",
      subtitle: "two containers, separate restarts",
      body: "orders passes its readiness probe, and the Pod is Ready. kubectl shows 2/2: the sidecar counts as a running container, and if it had a readiness probe, that would count too. Later, log-shipper runs out of memory and is killed. The kubelet restarts the sidecar alone, as restartPolicy: Always says. orders isn't restarted and the Pod stays Ready. It's the same as any container restart, just for a container that started first.",
      facts: [
        ["READY", "2/2 · orders and log-shipper"],
        ["SIDECAR DIES", "OOMKilled · restarted alone"],
        ["APP", "not restarted · still Ready"],
        ["RESTARTS", "log-shipper 1 · orders 0"],
      ],
      view: "initpod",
      focus: ["ip.api", "ip.kubelet", "ip.cri", "ip.side", "ip.web"],
      events: [
        ev({
          id: "is22", at: 33000, src: KUBELET, dst: API, layer: "api", size: "1.2 KB", title: "READY", path: ["ip.kubelet", "ip.api"],
          says: "orders passes its readiness probe. The Pod is Ready, and joins its Service's endpoints.",
          info: `PATCH pods/${POD}/status · Ready=True`,
          pods: { node2: ["other", "v1", "v1", "v2"] },
          decoded: [sec("KUBECTL GET POD", [["READY", "2/2", true], ["STATUS", "Running"], ["RESTARTS", "1 · migrate's retry counts"]])],
        }),
        ev({
          id: "is23", at: 5 * 60000, src: "log-shipper", dst: CRI, layer: "drop", size: " - ", title: "THE SIDECAR IS KILLED", path: ["ip.side", "ip.cri"],
          says: "A burst of logs, and log-shipper goes over its memory limit. The kernel kills it.",
          info: "container log-shipper · exited · 137 · OOMKilled",
          decoded: [sec("LOG-SHIPPER", [["limit", "64Mi"], ["reason", "OOMKilled", true], ["orders", "unaffected · its own cgroup, its own limit"]])],
        }),
        ev({
          id: "is24", at: 5 * 60000 + 300, src: CRI, dst: "log-shipper", layer: "node", size: " - ", title: "RESTARTED ALONE", path: ["ip.cri", "ip.side"],
          says: "The kubelet restarts the sidecar. The app keeps running and keeps serving.",
          info: "StartContainer  log-shipper · restartCount 1",
          decoded: [sec("RESTART", [["log-shipper", "restartCount 1", true], ["orders", "untouched · Ready"], ["lines written while it was down", "still in the file, read when it's back"]])],
          note: "A sidecar is restarted even after the app has started, which an ordinary init container never is. That's what restartPolicy: Always on an init container adds.",
        }),
      ],
    },
    {
      title: "STOPPED IN REVERSE",
      subtitle: "the app first, the sidecar last",
      body: "Later the Pod is deleted. The kubelet stops the containers in the reverse of the order they started. orders gets SIGTERM first, finishes its requests and exits. Only when it's gone does log-shipper get its SIGTERM, so it can send the app's last lines before it stops. With an old-style sidecar, both got SIGTERM at the same moment, and a log shipper could exit before the app's last words. The same rule lets a Job finish: once its main container completes, its sidecars are stopped too.",
      facts: [
        ["FIRST", "orders · SIGTERM · exits in 4 s"],
        ["THEN", "log-shipper · SIGTERM · flushes, exits"],
        ["GRACE PERIOD", "30 s, shared by both"],
        ["IN A JOB", "sidecars stop when the main container completes"],
      ],
      view: "initpod",
      focus: ["ip.api", "ip.kubelet", "ip.cri", "ip.side", "ip.web", "ip.logs"],
      events: [
        ev({
          id: "is25", at: 60 * 60000, src: API, dst: KUBELET, layer: "control", size: "1.3 KB", title: "THE POD IS DELETED", path: ["ip.api", "ip.kubelet"],
          says: "The Pod gets a deletionTimestamp. The kubelet starts shutting it down.",
          info: `WATCH MODIFIED Pod ${POD} · deletionGracePeriodSeconds 30`,
          pods: { node2: ["other", "v1", "v1", "terminating"] },
          decoded: [sec("SHUTDOWN", [["grace period", "30 s"], ["order", "app containers, then sidecars in reverse order", true]])],
        }),
        ev({
          id: "is26", at: 60 * 60000 + 100, src: CRI, dst: "orders", layer: "node", size: " - ", title: "SIGTERM TO THE APP", path: ["ip.cri", "ip.web"],
          says: "orders gets SIGTERM first. log-shipper keeps running.",
          info: "StopContainer  orders · SIGTERM",
          decoded: [sec("NOW", [["orders", "SIGTERM · finishing its requests", true], ["log-shipper", "running · still reading the file"]])],
        }),
        ev({
          id: "is27", at: 60 * 60000 + 4100, src: "orders", dst: "app-logs", layer: "state", size: "0.1 KB", title: "LAST WORDS", path: ["ip.web", "ip.logs"],
          says: "orders writes its last line and exits 0.",
          info: "/var/log/app/orders.log · shutdown complete → exit 0",
          decoded: [sec("ORDERS", [["last line", "shutdown complete"], ["exit", "0 · after 4 s"]])],
        }),
        ev({
          id: "is28", at: 60 * 60000 + 4200, src: CRI, dst: "log-shipper", layer: "node", size: " - ", title: "NOW THE SIDECAR", path: ["ip.cri", "ip.side"],
          says: "The app is gone, so the kubelet sends SIGTERM to log-shipper. It has read every line.",
          info: "StopContainer  log-shipper · SIGTERM",
          decoded: [sec("LOG-SHIPPER", [["sent", "every line, including shutdown complete", true], ["time left", "26 s of the grace period"]])],
        }),
        ev({
          id: "is29", at: 60 * 60000 + 4900, src: KUBELET, dst: API, layer: "api", size: "0.3 KB", title: "POD GONE", path: ["ip.kubelet", "ip.api"],
          says: "Both have exited. The kubelet removes the sandbox and deletes the Pod for good.",
          info: `DELETE pods/${POD} · gracePeriodSeconds=0`,
          pods: { node2: ["other", "v1", "v1"] },
          decoded: [sec("REMOVED", [["containers", "orders, then log-shipper"], ["sandbox", "pause stopped · Pod IP released"], ["emptyDir", "deleted with the Pod"]])],
          note: "In a Job, this ordering is what lets the Job complete. Without native sidecars, a sidecar never exits on its own, so the Pod never finishes.",
        }),
      ],
    },
  ],
  timingNote: "The times show order and scale. Real waits depend on the database, the images and the back-off.",
  timing: [
    { value: "t1", label: "scheduled to node-2", layer: "control", start: 0, duration: 520 },
    { value: "t2", label: "wait-for-db loops", layer: "node", start: 900, duration: 8150 },
    { value: "t3", label: "migrate fails, waits, succeeds", layer: "drop", start: 9250, duration: 16750 },
    { value: "t4", label: "sidecar, then the app", layer: "node", start: 26200, duration: 6800 },
    { value: "t5", label: "sidecar restarted alone", layer: "node", start: 5 * 60000, duration: 300 },
    { value: "t6", label: "stopped in reverse", layer: "node", start: 60 * 60000, duration: 4900 },
  ],
  summary: {
    title: "AN ORDER YOU CAN COUNT ON",
    body: "The kubelet starts a Pod in a fixed order. First the sandbox. Then the init containers, one at a time, each run until it exits 0 and retried if it doesn't. A native sidecar is an init container that stays: the kubelet waits for it to start, not to finish, restarts it on its own when it dies, and stops it only after the app. The app starts last and stops first. Use init containers for work that must be done before the app runs, and make them safe to run twice. Use a sidecar for anything that has to be there for the app's whole life.",
    facts: [
      ["INIT", "in order · to completion · retried"],
      ["SIDECAR", "restartPolicy: Always · up before the app"],
      ["SHUTDOWN", "app first · sidecars after, in reverse"],
      ["NEXT", "OOMKilled"],
    ],
  },
}
