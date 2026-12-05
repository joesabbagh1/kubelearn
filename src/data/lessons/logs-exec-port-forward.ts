import type { Lesson } from "../types"
import { ev, layer, sec } from "./helpers"

const API = "kube-apiserver"
const KUBELET = "kubelet · node-2"
const CRI = "containerd"
const POD = "web-6f7c9d8b4-x2kqp"
const UID = "8c41e2a7-…"
const LOGDIR = `/var/log/pods/default_${POD}_${UID}/web`
const KUBELET_URL = "https://10.0.1.12:10250"
const S = 1000

export const logsExecPortForward: Lesson = {
  id: "logs-exec-port-forward",
  title: "Logs, exec and port-forward",
  subtitle: "Streams through the kubelet",
  category: "node",
  seo: {
    title: "How kubectl logs, exec and port-forward work",
    description: "What kubectl logs, exec and port-forward really do: the API server's connection to the kubelet, log files on the node, the runtime's streams and WebSockets.",
  },
  actors: ["you", "cp", "node1", "node2"],
  opens: { node2: "streams" },
  pods: { node1: ["other", "v1"], node2: ["other", "v1", "v1"] },
  lanes: {
    kubectl: "you",
    [API]: "API server",
    [KUBELET]: "kubelet",
    [CRI]: "containerd",
    "0.log": "log files",
    web: "web Pod", sh: "web Pod", "curl": "you",
  },
  overview: {
    body: "kubectl logs, kubectl exec and kubectl port-forward feel like reaching straight into a container. They don't: your laptop can't even reach node-2. Each one is a request to the API server, which checks it and opens a connection of its own to the kubelet on the Pod's node. From there logs are read from files on the node's disk, and exec and port-forward become streams that the container runtime carries into the Pod. Follow all three to the same Pod, web-…-x2kqp on node-2, and see what each one costs and when it can't work.",
    facts: [
      ["THE ONLY ADDRESS KUBECTL USES", "10.0.0.10:6443, the API server"],
      ["THE API SERVER CALLS", `${KUBELET_URL} · the kubelet`],
      ["LOGS", "files on node-2 · read by the kubelet"],
      ["EXEC · PORT-FORWARD", "streams · WebSocket to the API server, then on to containerd"],
    ],
  },
  steps: [
    {
      title: "THE SAME DOOR",
      subtitle: "kubectl only knows the API server",
      body: "kubectl logs web-…-x2kqp is a GET on the Pod's log subresource. The API server authenticates you and checks RBAC: reading logs needs get on pods/log, which a role that can read Pods doesn't give by itself. Then it looks up the Pod's spec.nodeName, node-2, and the node's address, and calls the kubelet's own HTTPS server on port 10250, with a client certificate of its own. The kubelet checks that certificate and asks the API server whether its owner may use the node's API. From here the API server only relays bytes. Your laptop never talks to node-2.",
      facts: [
        ["REQUEST", `GET /api/v1/namespaces/default/pods/${POD}/log`],
        ["RBAC", "get on pods/log"],
        ["THEN", `${KUBELET_URL}/containerLogs/default/${POD}/web`],
        ["AS", "kube-apiserver-kubelet-client · a client certificate"],
      ],
      view: "cluster",
      focus: ["you", "api", "node2"],
      events: [
        ev({
          id: "ks1", at: 0, src: "kubectl", dst: API, layer: "api", size: "0.3 KB", title: "KUBECTL LOGS", path: ["you", "api"],
          says: "You ask for the web container's logs. kubectl sends one GET to the API server.",
          info: `kubectl logs ${POD} --tail=20 -f  →  GET …/pods/${POD}/log?container=web&follow=true&tailLines=20`,
          decoded: [
            sec("HTTP/2 REQUEST", [["path", `/api/v1/namespaces/default/pods/${POD}/log`], ["query", "container=web · follow=true · tailLines=20", true]]),
            sec("CHECKED", [["authentication", "your client certificate · user jo"], ["RBAC", "get pods/log in default · allowed", true]]),
          ],
          note: "Reading Pods and reading their logs are separate permissions. Logs can hold anything an app prints, tokens included, so many teams grant pods but not pods/log.",
        }),
        ev({
          id: "ks2", at: 3, src: API, dst: KUBELET, layer: "api", size: "0.4 KB", title: "THE API SERVER CALLS THE KUBELET", path: ["api", "node2"],
          says: "The API server finds the Pod's node and calls that node's kubelet on port 10250.",
          info: `GET ${KUBELET_URL}/containerLogs/default/${POD}/web?follow=true&tailLines=20`,
          frame: [layer("IPv4", "10.0.0.10 → 10.0.1.12", 20), layer("TCP", "51834 → 10250", 20), layer("TLS", "client certificate: kube-apiserver-kubelet-client", 120), layer("HTTP/1.1", "GET /containerLogs/…", 180)],
          decoded: [
            sec("WHERE", [["Pod's spec.nodeName", "node-2"], ["node's address", "InternalIP 10.0.1.12 · kubelet port 10250"]]),
            sec("KUBELET CHECKS THE CALLER", [["authentication", "client certificate · CN kube-apiserver-kubelet-client", true], ["authorization", "a SubjectAccessReview: may this user get nodes/proxy on node-2? · yes"]]),
          ],
          note: "Anyone who can reach port 10250 and get past the kubelet's checks can read logs and run commands on every Pod on that node. That's why anonymous access to the kubelet is off, and why nodes/proxy is a permission to hand out carefully.",
        }),
      ],
    },
    {
      title: "LOGS ARE FILES",
      subtitle: "the kubelet reads them off the disk",
      body: "Inside node-2. When the web container writes to stdout, the write goes into a pipe, and containerd, reading the other end, appends it to a file, one line per write, with a timestamp and the stream's name in front. The kubelet answers the log request by reading that file itself: the last 20 lines, then, because you asked to follow, every new line as it lands. The files are rotated at 10 MiB, five kept, so old logs simply fall off the end. And a container that restarted starts a new file: the old one is still there, for kubectl logs --previous.",
      facts: [
        ["FILE", `${LOGDIR}/0.log`],
        ["LINE FORMAT", "timestamp · stdout or stderr · F or P · the text"],
        ["ROTATION", "10 MiB · 5 files · by the kubelet"],
        ["--PREVIOUS", "the file of the container's last run, if it restarted"],
      ],
      view: "streams",
      focus: ["sx.api", "sx.kubelet", "sx.cri", "sx.logs", "sx.web"],
      events: [
        ev({
          id: "ks3", at: 4, src: "web", dst: "0.log", layer: "node", size: "0.1 KB", title: "STDOUT TO A FILE", path: ["sx.web", "sx.logs"],
          says: "The app writes a line to stdout. containerd reads it from the pipe and appends it to the container's log file.",
          info: `write(1, "GET /api/orders 200 12ms\\n")  →  ${LOGDIR}/0.log`,
          decoded: [sec("ONE LINE IN 0.LOG", [["timestamp", "2026-12-05T10:00:01.482913077Z"], ["stream", "stdout"], ["tag", "F · a full line · P would be part of a long one"], ["text", "GET /api/orders 200 12ms", true]])],
          note: "Nothing in the app knows about Kubernetes logging. Write to stdout and stderr, and the node does the rest. A log shipper such as Fluent Bit reads these same files from every node.",
        }),
        ev({
          id: "ks4", at: 5, src: KUBELET, dst: "0.log", layer: "node", size: "2.1 KB", title: "THE KUBELET READS IT", path: ["sx.kubelet", "sx.logs"],
          says: "The kubelet finds the newest file for container web and reads the last 20 lines.",
          info: `open ${LOGDIR}/0.log · seek to the 20th line from the end`,
          decoded: [
            sec("WHICH FILE", [["Pod UID · container", `${UID} · web`], ["restart count", "0 → 0.log", true], ["--previous", "would read the file of restart count − 1"]]),
            sec("TO KUBECTL", [["sent", "the text of each line · the CRI prefix stripped"], ["--timestamps", "puts the timestamp back"]]),
          ],
        }),
        ev({
          id: "ks5", at: 8, src: KUBELET, dst: API, layer: "api", size: "2.0 KB", title: "BACK THE WAY IT CAME", path: ["sx.kubelet", "sx.api"],
          says: "The lines go back to the API server, which relays them to kubectl, then the connection stays open.",
          info: "200 OK · Transfer-Encoding: chunked",
          decoded: [sec("FOLLOW", [["the kubelet", "watches the file for new lines"], ["each new line", "one more chunk, through the API server to your terminal", true], ["the file rotates", "the kubelet moves on to the new one"]])],
        }),
        ev({
          id: "ks6", at: 4 * S, src: "web", dst: "0.log", layer: "node", size: "0.1 KB", title: "A NEW LINE", path: ["sx.web", "sx.logs"],
          says: "Four seconds later the app logs another request. It reaches your terminal within a moment.",
          info: "GET /api/cart 200 9ms",
          decoded: [sec("PATH OF ONE LINE", [["app → pipe → containerd → file", "on node-2"], ["file → kubelet → API server → kubectl", "over two connections, both already open", true]])],
          note: "When the node is gone, so are these files, and kubectl logs has nothing to read. Logs you need to keep belong in a system that collects them off the nodes.",
        }),
      ],
    },
    {
      title: "EXEC",
      subtitle: "a stream, upgraded",
      body: "kubectl exec -it web-…-x2kqp -- sh needs more than a response: it needs a connection that carries your keystrokes in and the shell's output out, at the same time. kubectl asks the API server to upgrade the request to a WebSocket, with one numbered channel for each stream. RBAC wants create on pods/exec, a far stronger permission than reading logs: it lets you run anything in the container. The API server opens its own stream to the kubelet, still spoken in the older SPDY protocol, and translates between the two. The kubelet asks containerd, over CRI, to prepare an exec, and gets back a one-time URL on the node's loopback.",
      facts: [
        ["REQUEST", `POST …/pods/${POD}/exec?command=sh&stdin=true&stdout=true&tty=true`],
        ["RBAC", "create on pods/exec"],
        ["KUBECTL ↔ API SERVER", "WebSocket · v5.channel.k8s.io · since 1.31"],
        ["KUBELET → CONTAINERD", "CRI Exec · returns a streaming URL"],
      ],
      view: "streams",
      focus: ["sx.api", "sx.kubelet", "sx.cri"],
      events: [
        ev({
          id: "ks7", at: 60 * S, src: "kubectl", dst: API, layer: "api", size: "0.6 KB", title: "UPGRADE TO WEBSOCKET", path: ["sx.api", "sx.api"],
          says: "kubectl asks the API server to turn the exec request into a WebSocket.",
          info: `kubectl exec -it ${POD} -- sh  →  GET …/exec?… Upgrade: websocket`,
          decoded: [
            sec("HANDSHAKE", [["Upgrade", "websocket"], ["Sec-WebSocket-Protocol", "v5.channel.k8s.io", true], ["response", "101 Switching Protocols"]]),
            sec("CHANNELS", [["0", "stdin"], ["1", "stdout"], ["2", "stderr"], ["3", "errors and the exit status"], ["4", "terminal size"]]),
            sec("RBAC", [["create pods/exec", "allowed"], ["it means", "running any command, as the container's user, with the container's mounts and tokens"]]),
          ],
        }),
        ev({
          id: "ks8", at: 60 * S + 5, src: API, dst: KUBELET, layer: "api", size: "0.5 KB", title: "ON TO THE KUBELET", path: ["sx.api", "sx.kubelet"],
          says: "The API server opens a stream of its own to the kubelet, and will translate between the two.",
          info: `POST ${KUBELET_URL}/exec/default/${POD}/web?command=sh&input=1&output=1&tty=1`,
          decoded: [sec("TWO HALVES", [["kubectl ↔ API server", "WebSocket"], ["API server ↔ kubelet", "SPDY/3.1 · the protocol the kubelet still speaks", true], ["before 1.31", "SPDY all the way, which many proxies and load balancers can't carry"]])],
        }),
        ev({
          id: "ks9", at: 60 * S + 8, src: KUBELET, dst: CRI, layer: "node", size: "0.3 KB", title: "CRI EXEC", path: ["sx.kubelet", "sx.cri"],
          says: "The kubelet asks containerd to prepare an exec, and gets back a one-time URL.",
          info: "gRPC runtime.v1.RuntimeService/Exec",
          decoded: [
            sec("EXECREQUEST", [["container_id", "3f9a1c…  (web)"], ["cmd", '["sh"]'], ["tty · stdin · stdout", "true · true · true"]]),
            sec("EXECRESPONSE", [["url", "http://127.0.0.1:42371/exec/Hx7kR2pQ", true], ["good for", "one connection, in the next minute"]]),
          ],
          note: "The kubelet then connects to that URL itself and joins it to the API server's stream. Nothing outside node-2 ever sees containerd's streaming server: it listens on the loopback only.",
        }),
      ],
    },
    {
      title: "INSIDE THE CONTAINER",
      subtitle: "a new process in old namespaces",
      body: "containerd starts sh inside the web container: in its mount, network, PID and other namespaces, in its cgroup, as its user. It is a new process beside the app, not a login into anything, and it sees exactly what the app sees: the app's files, its environment, the ServiceAccount token at /var/run/secrets. Each key you press goes in on channel 0, through the API server and the kubelet, and the shell's echo comes back on channel 1. When you resize your terminal, kubectl sends the new size on channel 4. When the shell exits, its exit code comes back on channel 3, and kubectl exits with it.",
      facts: [
        ["PROCESS", "sh · PID 14 in the container · beside the app's PID 1"],
        ["SEES", "the container's filesystem, environment and token"],
        ["EACH KEYSTROKE", "kubectl → API server → kubelet → containerd → sh"],
        ["NEEDS", "a shell in the image · a distroless image has none"],
      ],
      view: "streams",
      focus: ["sx.kubelet", "sx.cri", "sx.web"],
      events: [
        ev({
          id: "ks10", at: 60 * S + 30, src: CRI, dst: "sh", layer: "node", size: " - ", title: "A SHELL JOINS THE CONTAINER", path: ["sx.cri", "sx.web"],
          says: "containerd starts sh inside the container's namespaces and cgroup.",
          info: "runc exec --tty 3f9a1c… sh",
          decoded: [sec("NEW PROCESS", [["namespaces", "the container's: mnt, net, pid, ipc, uts", true], ["cgroup", "the container's · counts against its memory limit"], ["user", "the container's · uid 10001"], ["PID", "14 · the app is 1"]])],
        }),
        ev({
          id: "ks11", at: 63 * S, src: "kubectl", dst: "sh", layer: "net", size: "6 B", title: "A KEYSTROKE IN", path: ["sx.kubelet", "sx.web"],
          says: "You type ls. Each key travels in on channel 0 and arrives at the shell's stdin.",
          info: "channel 0 · 'l' 's' '\\r'",
          frame: [layer("TLS", "to the API server", 22), layer("WebSocket", "binary frame", 6), layer("channel", "0 · stdin", 1), layer("data", "ls\\r", 3, true)],
          decoded: [sec("ONE KEY'S PATH", [["kubectl → API server", "WebSocket frame, channel 0"], ["API server → kubelet", "SPDY stream: stdin"], ["kubelet → containerd → sh", "on node-2", true]])],
        }),
        ev({
          id: "ks12", at: 63 * S + 20, src: "sh", dst: "kubectl", layer: "net", size: "0.2 KB", title: "OUTPUT OUT", path: ["sx.web", "sx.kubelet"],
          says: "The shell's output comes back the same way, on channel 1.",
          info: "channel 1 · app  config  node_modules  package.json",
          decoded: [sec("STDOUT", [["channel", "1", true], ["with tty=true", "stderr is merged into it, as in any terminal"]])],
        }),
        ev({
          id: "ks13", at: 75 * S, src: "sh", dst: "kubectl", layer: "net", size: "0.1 KB", title: "EXIT", path: ["sx.web", "sx.kubelet"],
          says: "You type exit. The exit status comes back on channel 3, and every connection closes.",
          info: 'channel 3 · {"status": "Success"}',
          decoded: [sec("CLOSE", [["sh", "exit 0", true], ["kubectl", "exits 0 too · a non-zero code would come back as a NonZeroExitCode reason"], ["the app", "untouched: it was never part of this"]])],
          note: "Anything changed through exec, a file edited or a package installed, lives only in this container's writable layer. The next restart starts from the image again.",
        }),
      ],
    },
    {
      title: "PORT-FORWARD",
      subtitle: "a tunnel into the Pod's network",
      body: "kubectl port-forward pod/web-…-x2kqp 8080:8080 listens on port 8080 on your laptop. Each connection made to it becomes a pair of channels, data and errors, on a stream that takes the same road as exec: WebSocket to the API server, SPDY to the kubelet, a CRI PortForward call that gives a streaming URL. At the end of the road, containerd enters the Pod's network namespace and dials 127.0.0.1:8080 there. So the app sees a connection from its own localhost. No Service, no kube-proxy rules and no NetworkPolicy are involved: the bytes never cross the Pod network at all.",
      facts: [
        ["ON YOUR LAPTOP", "127.0.0.1:8080, listened on by kubectl"],
        ["RBAC", "create on pods/portforward"],
        ["IN THE POD", "containerd dials 127.0.0.1:8080 in its network namespace"],
        ["BYPASSES", "Services · kube-proxy · NetworkPolicy"],
      ],
      view: "streams",
      focus: ["sx.api", "sx.kubelet", "sx.cri", "sx.web"],
      events: [
        ev({
          id: "ks14", at: 120 * S, src: "kubectl", dst: API, layer: "api", size: "0.6 KB", title: "OPEN THE TUNNEL", path: ["sx.api", "sx.kubelet"],
          says: "kubectl opens a port-forward stream. The API server and the kubelet set it up the same way as exec.",
          info: `kubectl port-forward pod/${POD} 8080:8080  →  …/pods/${POD}/portforward · Upgrade: websocket`,
          decoded: [
            sec("ROAD", [["kubectl ↔ API server", "WebSocket · the SPDY stream tunnelled inside it"], ["API server ↔ kubelet", "SPDY"], ["kubelet → containerd", "CRI PortForward · pod_sandbox_id, port 8080 → a streaming URL", true]]),
            sec("ON YOUR LAPTOP", [["listening", "127.0.0.1:8080 and [::1]:8080"], ["one stream", "for every connection made to it"]]),
          ],
        }),
        ev({
          id: "ks15", at: 125 * S, src: "curl", dst: "web", layer: "net", size: "0.2 KB", title: "A REQUEST THROUGH IT", path: ["sx.kubelet", "sx.web"],
          says: "You run curl localhost:8080. The request rides the tunnel, and containerd dials the app from inside the Pod.",
          info: "GET /healthz  ·  channel data, port 8080",
          frame: [layer("TLS", "to the API server", 22), layer("WebSocket", "binary frame", 6), layer("SPDY", "data stream · port 8080", 8), layer("HTTP", "GET /healthz", 78, true)],
          decoded: [
            sec("INSIDE THE POD", [["containerd", "enters the Pod's network namespace"], ["dials", "127.0.0.1:8080", true], ["the app sees", "a connection from 127.0.0.1"]]),
            sec("NOT INVOLVED", [["Service web", "–"], ["kube-proxy · iptables", "–"], ["NetworkPolicy", "– · the bytes never cross eth0"]]),
          ],
        }),
        ev({
          id: "ks16", at: 125 * S + 12, src: "web", dst: "curl", layer: "net", size: "0.2 KB", title: "THE ANSWER", path: ["sx.web", "sx.kubelet"],
          says: "The app answers, and the reply goes back along the tunnel to curl on your laptop.",
          info: "HTTP/1.1 200 OK · ok",
          decoded: [sec("WHAT IT'S FOR", [["good for", "a quick look at one Pod, a database console, a debug endpoint"], ["not for", "real traffic: every byte goes through the API server, and the tunnel dies with the Pod", true], ["port-forward svc/web", "picks one Pod behind the Service, once, and sticks to it"]])],
        }),
      ],
    },
    {
      title: "NO SHELL TO EXEC",
      subtitle: "an ephemeral container",
      body: "Many images ship without a shell, on purpose. exec then fails before anything starts: containerd can't find sh in the image. kubectl debug brings its own tools instead. It adds an ephemeral container to the running Pod, through a subresource of its own, with an image that has a shell, and with --target it shares the web container's process namespace, so ps shows the app. The kubelet starts it like any other container, and kubectl attaches to it over the same kind of stream. An ephemeral container can't be removed: it stays in the Pod's spec until the Pod is replaced.",
      facts: [
        ["EXEC FAILS", 'exec: "sh": executable file not found in $PATH'],
        ["INSTEAD", `kubectl debug -it ${POD} --image=busybox:1.37 --target=web`],
        ["RBAC", "patch on pods/ephemeralcontainers"],
        ["STAYS", "in the Pod's spec until the Pod is replaced"],
      ],
      view: "cluster",
      focus: ["you", "api", "node2"],
      events: [
        ev({
          id: "ks17", at: 300 * S, src: "kubectl", dst: API, layer: "api", size: "0.2 KB", title: "NO SH IN THE IMAGE", path: ["you", "api"],
          says: "After a new release built on a distroless image, the same exec fails at once.",
          info: `kubectl exec -it ${POD} -- sh  →  channel 3: exec failed`,
          decoded: [sec("ERROR", [["from containerd", 'exec: "sh": executable file not found in $PATH', true], ["kubectl", "prints the error and exits non-zero"], ["the image", "gcr.io/distroless/nodejs22-debian12 · no shell, no package manager"]])],
        }),
        ev({
          id: "ks18", at: 310 * S, src: "kubectl", dst: API, layer: "api", size: "1.1 KB", title: "ADD AN EPHEMERAL CONTAINER", path: ["you", "api"],
          says: "kubectl debug adds a container with a shell to the running Pod.",
          info: `PATCH /api/v1/namespaces/default/pods/${POD}/ephemeralcontainers`,
          decoded: [sec("SPEC.EPHEMERALCONTAINERS", [["name", "debugger-7k2xq"], ["image", "busybox:1.37"], ["targetContainerName", "web · shares its process namespace", true], ["no", "ports, probes or resources · it is a visitor"]])],
        }),
        ev({
          id: "ks19", at: 312 * S, src: API, dst: KUBELET, layer: "control", size: "3.4 KB", title: "THE KUBELET STARTS IT", path: ["api", "node2"],
          says: "node-2's kubelet sees the new container in the Pod's spec, starts it, and kubectl attaches to it.",
          info: `WATCH MODIFIED Pod ${POD}  ·  then POST …/attach`,
          decoded: [
            sec("ON NODE-2", [["pulled", "busybox:1.37"], ["started in", "the Pod's sandbox · beside web"], ["ps", "shows web's node process as well as its own", true]]),
            sec("THEN", [["attach", "the same stream as exec, to the new container's stdin and stdout"], ["after you exit", "the container stops, and stays listed in the spec"]]),
          ],
        }),
      ],
    },
  ],
  timing: [
    { value: "t1", label: "logs request to first lines", layer: "api", start: 0, duration: 8 },
    { value: "t2", label: "exec: upgrade to a running shell", layer: "node", start: 60 * S, duration: 30 },
    { value: "t3", label: "port-forward: request and answer", layer: "net", start: 125 * S, duration: 12 },
  ],
  timingNote: "Times from one illustrative run, with the API server and node-2 in the same data centre. Every byte of exec and port-forward crosses two extra hops, so from far away they feel slower than a direct connection would.",
  summary: {
    title: "THREE TOOLS, ONE ROAD",
    body: "kubectl logs, exec and port-forward all take the same road: your laptop to the API server, the API server to the kubelet on the Pod's node, and only then the node itself. Logs are files the kubelet reads off its own disk, which is why they vanish with the node. Exec and port-forward are streams the API server relays and the container runtime carries into the Pod, one as a new process in the container's namespaces, the other as a connection from the Pod's own localhost. Each one is a separate permission on a Pod subresource, and exec is the one to guard: it runs anything, as the app.",
    facts: [
      ["ROAD", "kubectl → API server → kubelet :10250 → containerd"],
      ["LOGS", "pods/log · files on the node · gone with the node"],
      ["EXEC", "pods/exec · a new process in the container"],
      ["NEXT", "Mounting a volume"],
    ],
  },
}
