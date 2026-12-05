import type { Lesson } from "../types"
import { ev, sec } from "./helpers"

const API = "kube-apiserver"
const CCM = "cloud-controller-manager"
const AWS = "AWS API"
const LB = "load balancer"
const NODEPORT = "31380"
const HC_PORT = "32198"
const LB_NAME = "a8f3c2e1d94b4c7f9a1e5b6d2c3f4a5b"
const HOST = `${LB_NAME.slice(0, 32)}-6f1d2c3b4a5e6f70.elb.eu-west-1.amazonaws.com`
const POD = "web-6f7c9d8b4-x2kqp"
const S = 1000

export const loadbalancerService: Lesson = {
  id: "loadbalancer-service",
  title: "A LoadBalancer Service",
  subtitle: "The cloud builds the front door",
  category: "network",
  seo: {
    title: "How a Kubernetes LoadBalancer Service works",
    description: "How a LoadBalancer Service gets a real cloud load balancer: the cloud controller, NodePorts, health checks, externalTrafficPolicy and cleanup, step by step.",
  },
  actors: ["you", "visitor", "lb", "cloud", "cp", "node1", "node2", "web-svc"],
  pods: { node1: ["other", "v1", "v1", "v1"], node2: ["other", "other"] },
  lanes: {
    "kube-proxy · node-1": "node-1", [POD]: "node-1",
    "kube-proxy · node-2": "node-2",
  },
  overview: {
    body: "A ClusterIP is only reachable from inside the cluster. To let the internet in, you set type: LoadBalancer on a Service, and a few minutes later it has a public address. Kubernetes itself has no load balancer to give. The cloud controller manager does it: it asks the cloud provider for one, points it at a port open on every node, and writes the address back. Follow one Service on AWS, from <pending> to a working address, through a visitor's packet, to the cleanup when the Service is deleted.",
    facts: [
      ["YOU WRITE", "type: LoadBalancer"],
      ["KUBERNETES ADDS", "a ClusterIP and a NodePort"],
      ["THE CLOUD CONTROLLER ADDS", "an AWS Network Load Balancer"],
      ["TRAFFIC", "load balancer → node:NodePort → Pod"],
    ],
  },
  steps: [
    {
      title: "TYPE: LOADBALANCER",
      subtitle: "a Service that asks for more",
      body: "You create Service web with type LoadBalancer. The API server does what it does for any Service, plus one thing. It allocates a ClusterIP, and because a LoadBalancer Service also needs a port on every node, a NodePort, 31380. kube-proxy on each node adds rules for that port, which send what arrives to web's Pods. The status has room for an external address, but nothing has filled it in, so kubectl shows <pending>. The API server can't fill it in itself: it has no load balancer to give.",
      facts: [
        ["CLUSTERIP", "10.96.0.42:80"],
        ["NODEPORT", `${NODEPORT} · on every node`],
        ["EXTERNAL-IP", "<pending>"],
        ["WHO FILLS IT IN", "whatever controller can talk to the cloud"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "node2", "web-svc"],
      events: [
        ev({
          id: "lb1", at: 0, src: "kubectl", dst: API, layer: "api", size: "0.5 KB", title: "CREATE THE SERVICE", path: ["you", "api"],
          says: "You create Service web with type LoadBalancer.",
          info: "POST /api/v1/namespaces/default/services",
          res: { "web-svc": { kind: "service", name: "Service web", sub: "LoadBalancer · <pending>", state: "creating" } },
          decoded: [
            sec("SPEC", [["type", "LoadBalancer", true], ["selector", "app: web"], ["ports[0]", "80 → targetPort 8080"]]),
            sec("METADATA.ANNOTATIONS", [["service.beta.kubernetes.io/aws-load-balancer-type", "nlb · a Network Load Balancer"]]),
          ],
        }),
        ev({
          id: "lb2", at: 6, src: API, dst: API, layer: "state", size: " - ", title: "A CLUSTERIP AND A NODEPORT", path: ["api", "api"],
          says: "The API server allocates a ClusterIP and a NodePort, and saves the Service with an empty status.",
          info: "allocated 10.96.0.42 · nodePort 31380",
          res: { "web-svc": { kind: "service", name: "Service web", sub: "LoadBalancer · <pending>" } },
          decoded: [
            sec("SAVED", [["spec.clusterIP", "10.96.0.42"], ["spec.ports[0].nodePort", NODEPORT, true], ["spec.externalTrafficPolicy", "Cluster · the default"], ["status.loadBalancer", "{} · empty", true]]),
            sec("KUBECTL GET SVC WEB", [["TYPE", "LoadBalancer"], ["EXTERNAL-IP", "<pending>"], ["PORT(S)", `80:${NODEPORT}/TCP`]]),
          ],
        }),
        ev({
          id: "lb3", at: 40, src: API, dst: "kube-proxy · node-2", layer: "control", size: "1.4 KB", title: "EVERY NODE OPENS THE PORT", path: ["api", "node2"],
          says: "kube-proxy on every node sees the Service and adds rules for 31380, even on node-2, which runs no web Pod.",
          info: "WATCH ADDED Service web · EndpointSlice web-x7k2p",
          decoded: [sec("KUBE-PROXY · NODE-2", [["KUBE-NODEPORTS", `tcp dpt:${NODEPORT} → KUBE-EXT-…`, true], ["endpoints", "3 Pods, all on node-1"], ["so a packet here", "is sent on to node-1"]])],
          note: "node-1's kube-proxy writes the same rules. A NodePort works on every node, whether or not the node runs a Pod of the Service.",
        }),
      ],
    },
    {
      title: "THE CLOUD CONTROLLER",
      subtitle: "a controller that talks to AWS",
      body: "The cloud controller manager runs on the control plane beside the usual controllers. It holds the cloud credentials. Its service controller watches Services, and web is type LoadBalancer with an empty status. First it adds a finalizer to web, so the Service can't disappear while a load balancer still exists for it. Then it calls the AWS API: create a Network Load Balancer, a target group that sends to port 31380 on each node, the nodes as targets, and a listener on port 80.",
      facts: [
        ["CONTROLLER", "service controller · in the cloud controller manager"],
        ["FINALIZER", "service.kubernetes.io/load-balancer-cleanup"],
        ["CREATES", "NLB · target group · listener :80"],
        ["TARGETS", `node-1 and node-2 · port ${NODEPORT}`],
      ],
      view: "cluster",
      focus: ["api", "kcm", "cloud", "web-svc"],
      events: [
        ev({
          id: "lb4", at: 300, src: API, dst: CCM, layer: "control", size: "1.4 KB", title: "IT SEES WEB", path: ["api", "kcm"],
          says: "The cloud controller manager's service controller sees a LoadBalancer Service with no load balancer.",
          info: "WATCH ADDED Service web · type LoadBalancer",
          decoded: [sec("SERVICE CONTROLLER", [["type", "LoadBalancer", true], ["status.loadBalancer", "empty · so create one"], ["runs in", "cloud-controller-manager, on the control plane"]])],
          note: "The cloud controller manager is drawn as the controller manager here: on this cluster it runs beside it on the control plane, as its own process.",
        }),
        ev({
          id: "lb5", at: 320, src: CCM, dst: API, layer: "api", size: "0.3 KB", title: "A FINALIZER FIRST", path: ["kcm", "api"],
          says: "Before creating anything, it adds a finalizer to the Service.",
          info: "PATCH services/web · metadata.finalizers",
          res: { "web-svc": { kind: "service", name: "Service web", sub: "LoadBalancer · <pending> · finalizer" } },
          decoded: [sec("METADATA.FINALIZERS", [["added", "service.kubernetes.io/load-balancer-cleanup", true], ["why", "a deleted Service waits until its load balancer is gone"]])],
        }),
        ev({
          id: "lb6", at: 500, src: CCM, dst: AWS, layer: "net", size: "1.8 KB", title: "CREATE A LOAD BALANCER", path: ["kcm", "cloud"],
          says: "It asks AWS for a Network Load Balancer, named after the Service's UID.",
          info: "elasticloadbalancing:CreateLoadBalancer · Type network",
          decoded: [
            sec("REQUEST", [["Name", LB_NAME, true], ["Type", "network"], ["Scheme", "internet-facing"], ["Subnets", "the cluster's public subnets, found by their tags"]]),
            sec("TAGS", [["kubernetes.io/service-name", "default/web"], ["kubernetes.io/cluster/kubelearn", "owned"]]),
          ],
        }),
        ev({
          id: "lb7", at: 1800, src: CCM, dst: AWS, layer: "net", size: "1.2 KB", title: "TARGETS AND A LISTENER", path: ["kcm", "cloud"],
          says: "It creates a target group for port 31380 on the nodes, registers both nodes, and adds a listener on port 80.",
          info: "CreateTargetGroup · RegisterTargets · CreateListener",
          decoded: [
            sec("TARGET GROUP", [["protocol · port", `TCP · ${NODEPORT}`, true], ["target type", "instance · the nodes themselves"], ["targets", "i-0a1b… node-1 · i-0c2d… node-2"], ["health check", `TCP to ${NODEPORT}`]]),
            sec("LISTENER", [["port", "80 · TCP"], ["forward to", "the target group"]]),
          ],
          note: "Nodes are targets, not Pods. The load balancer only knows node addresses and the NodePort; finding the Pod is kube-proxy's job.",
        }),
      ],
    },
    {
      title: "AN ADDRESS, WRITTEN BACK",
      subtitle: "<pending> no more",
      body: "AWS answers with the load balancer's DNS name. The cloud controller manager writes it into the Service's status, and kubectl get svc shows it under EXTERNAL-IP. Meanwhile the load balancer starts checking its targets: a TCP connection to port 31380 on each node, every 30 seconds. Both nodes answer, node-2 too, because its rules pass the connection on to a web Pod on node-1. A minute or two after you created the Service, the address works.",
      facts: [
        ["STATUS", "loadBalancer.ingress[0].hostname"],
        ["EXTERNAL-IP", `${HOST.slice(0, 18)}…`],
        ["HEALTH CHECK", `TCP :${NODEPORT} · every 30 s`],
        ["HEALTHY", "node-1 · node-2"],
      ],
      view: "cluster",
      focus: ["api", "kcm", "cloud", "lb", "node1", "node2", "web-svc"],
      events: [
        ev({
          id: "lb8", at: 2400, src: AWS, dst: CCM, layer: "net", size: "0.9 KB", title: "THE DNS NAME", path: ["cloud", "kcm"],
          says: "AWS returns the new load balancer's DNS name.",
          info: `DNSName ${HOST}`,
          decoded: [sec("RESPONSE", [["DNSName", HOST, true], ["State", "provisioning"], ["addresses", "one public IP per subnet · 203.0.113.50 in eu-west-1a"]])],
        }),
        ev({
          id: "lb9", at: 2600, src: CCM, dst: API, layer: "api", size: "0.4 KB", title: "WRITE THE STATUS", path: ["kcm", "api"],
          says: "It writes the hostname into the Service's status.",
          info: "PATCH services/web/status",
          res: { "web-svc": { kind: "service", name: "Service web", sub: "LoadBalancer · a8f3c2e1….elb…" } },
          decoded: [
            sec("STATUS.LOADBALANCER.INGRESS[0]", [["hostname", HOST, true]]),
            sec("KUBECTL GET SVC WEB", [["EXTERNAL-IP", `${HOST.slice(0, 24)}…`, true]]),
          ],
          note: "On AWS it's a name, not an IP: the load balancer's addresses can change, the name doesn't. Other clouds write an ip here instead.",
        }),
        ev({
          id: "lb10", at: 95 * S, src: LB, dst: "kube-proxy · node-2", layer: "net", size: "74 B", title: "HEALTH CHECKS", path: ["lb", "node2"],
          says: "The load balancer checks each node with a TCP connection to 31380. node-2 passes too.",
          info: `TCP SYN → 10.0.1.12:${NODEPORT} · SYN-ACK`,
          decoded: [sec("TARGET HEALTH", [["node-1", "healthy"], ["node-2", "healthy · no web Pod, but its rules forward the check to one", true], ["checked", "every 30 s · 3 in a row to change state"]])],
        }),
      ],
    },
    {
      title: "A VISITOR'S PACKET",
      subtitle: "two hops, one of them inside",
      body: "A visitor connects to the address. The load balancer picks a healthy node, node-2 this time, and forwards the packet to node-2's address on port 31380, keeping the visitor's IP as the source. kube-proxy's rules on node-2 pick one of web's Pods, all of which are on node-1. To make sure the reply comes back through node-2, they also replace the source with node-2's own address. So the Pod sees the request coming from node-2, not from the visitor.",
      facts: [
        ["LB PICKS", "node-2 · a healthy target"],
        ["NODE-2 DNAT", `:${NODEPORT} → 10.244.1.12:8080`],
        ["NODE-2 SNAT", "source → 10.0.1.12"],
        ["THE POD SEES", "node-2, not the visitor"],
      ],
      view: "cluster",
      focus: ["visitor", "lb", "node1", "node2"],
      events: [
        ev({
          id: "lb11", at: 120 * S, src: "visitor", dst: LB, layer: "net", size: "74 B", title: "TO THE ADDRESS", path: ["visitor", "lb"],
          says: "The visitor resolves the name and connects to port 80.",
          info: "198.51.100.7:51544 → 203.0.113.50:80 · SYN",
          decoded: [sec("PACKET", [["src", "198.51.100.7:51544"], ["dst", "203.0.113.50:80", true]])],
        }),
        ev({
          id: "lb12", at: 120 * S + 2, src: LB, dst: "kube-proxy · node-2", layer: "net", size: "74 B", title: "TO A NODE", path: ["lb", "node2"],
          says: "The load balancer picks node-2 and forwards the packet to its NodePort, source untouched.",
          info: `198.51.100.7:51544 → 10.0.1.12:${NODEPORT}`,
          decoded: [sec("PACKET", [["src", "198.51.100.7:51544 · kept", true], ["dst", `10.0.1.12:${NODEPORT} · node-2`, true], ["picked by", "a hash of the connection's addresses and ports"]])],
        }),
        ev({
          id: "lb13", at: 120 * S + 3, src: "kube-proxy · node-2", dst: POD, layer: "net", size: "74 B", title: "DNAT AND SNAT", path: ["node2", "node1"],
          says: "node-2's rules send it to a web Pod on node-1, and put node-2's address in as the source.",
          info: `10.0.1.12:41022 → 10.244.1.12:8080`,
          decoded: [
            sec("ON NODE-2", [["DNAT", `10.0.1.12:${NODEPORT} → 10.244.1.12:8080`, true], ["SNAT", "198.51.100.7 → 10.0.1.12", true], ["why SNAT", "so the reply comes back through node-2, which knows how to undo the DNAT"]]),
          ],
          note: "That second hop is what externalTrafficPolicy: Cluster means: any node can take the traffic, at the price of an extra hop and the visitor's address.",
        }),
        ev({
          id: "lb14", at: 120 * S + 5, src: POD, dst: "kube-proxy · node-2", layer: "net", size: "1.6 KB", title: "BACK TO NODE-2", path: ["node1", "node2"],
          says: "The Pod answers node-2, the address it saw. The reply goes back there.",
          info: "10.244.1.12:8080 → 10.0.1.12:41022",
          decoded: [sec("THE APP'S ACCESS LOG", [["client", "10.0.1.12 · node-2, not the visitor", true], ["X-Forwarded-For", "none · a Network Load Balancer doesn't speak HTTP"]])],
        }),
        ev({
          id: "lb15", at: 120 * S + 6, src: "kube-proxy · node-2", dst: "visitor", layer: "net", size: "1.6 KB", title: "OUT THE WAY IT CAME", path: ["node2", "lb"],
          says: "node-2 undoes both rewrites, and the reply leaves through the load balancer to the visitor.",
          info: "10.0.1.12 → 198.51.100.7:51544 · via the load balancer",
          decoded: [sec("ON NODE-2", [["un-SNAT", "10.0.1.12:41022 → 198.51.100.7:51544", true], ["un-DNAT", `10.244.1.12:8080 → 10.0.1.12:${NODEPORT}`], ["visitor sees", "203.0.113.50:80"]])],
        }),
      ],
    },
    {
      title: "ONLY NODES WITH PODS",
      subtitle: "externalTrafficPolicy: Local",
      body: "To see visitors' real addresses, you set externalTrafficPolicy: Local. Now a node only sends NodePort traffic to Pods on itself, so no second hop and no SNAT. A node with no local Pod would drop the traffic, so the API server also gives the Service a health check port, 32198. kube-proxy answers there with 200 if the node has a ready web Pod and 503 if not. The cloud controller switches the load balancer's health check to that port, and node-2 is taken out of rotation.",
      facts: [
        ["POLICY", "externalTrafficPolicy: Local"],
        ["HEALTH CHECK", `HTTP :${HC_PORT}/healthz · by kube-proxy`],
        ["NODE-2", "503 · 0 local endpoints · unhealthy"],
        ["THE POD SEES", "198.51.100.7, the visitor"],
      ],
      view: "cluster",
      focus: ["you", "api", "kcm", "cloud", "lb", "node1", "node2", "web-svc"],
      events: [
        ev({
          id: "lb16", at: 600 * S, src: "kubectl", dst: API, layer: "api", size: "0.2 KB", title: "SET IT TO LOCAL", path: ["you", "api"],
          says: "You change the Service's externalTrafficPolicy to Local. The API server adds a health check port.",
          info: "PATCH services/web · externalTrafficPolicy: Local",
          res: { "web-svc": { kind: "service", name: "Service web", sub: "LoadBalancer · Local" } },
          decoded: [sec("SPEC", [["externalTrafficPolicy", "Cluster → Local", true], ["healthCheckNodePort", `${HC_PORT} · allocated`, true]])],
        }),
        ev({
          id: "lb17", at: 600 * S + 400, src: CCM, dst: AWS, layer: "net", size: "0.6 KB", title: "A NEW HEALTH CHECK", path: ["kcm", "cloud"],
          says: "The cloud controller manager points the target group's health check at the new port.",
          info: "elasticloadbalancing:ModifyTargetGroup",
          decoded: [sec("HEALTH CHECK", [["before", `TCP :${NODEPORT}`], ["after", `HTTP :${HC_PORT} /healthz`, true]])],
        }),
        ev({
          id: "lb18", at: 630 * S, src: LB, dst: "kube-proxy · node-2", layer: "drop", size: "0.2 KB", title: "NODE-2 SAYS NO", path: ["lb", "node2"],
          says: "node-2's kube-proxy answers 503: it has no web Pod. The load balancer stops sending to node-2.",
          info: `GET 10.0.1.12:${HC_PORT}/healthz → 503`,
          decoded: [
            sec("KUBE-PROXY · NODE-2", [["localEndpoints", "0", true], ["status", "503 Service Unavailable"]]),
            sec("KUBE-PROXY · NODE-1", [["localEndpoints", "3"], ["status", "200 OK"]]),
            sec("TARGET HEALTH", [["node-1", "healthy"], ["node-2", "unhealthy · out of rotation", true]]),
          ],
        }),
        ev({
          id: "lb19", at: 700 * S, src: LB, dst: POD, layer: "net", size: "74 B", title: "STRAIGHT TO NODE-1", path: ["lb", "node1"],
          says: "Every connection now goes to node-1, and stays there. The Pod sees the visitor's own address.",
          info: `198.51.100.7:51602 → 10.0.1.11:${NODEPORT} → 10.244.1.12:8080`,
          decoded: [sec("ON NODE-1", [["DNAT", `:${NODEPORT} → a local web Pod`], ["SNAT", "none", true], ["the app's log", "client 198.51.100.7", true]])],
          note: "Local balances per node, not per Pod. With 2 Pods on one node and 1 on another, the load balancer still splits traffic between the two nodes evenly, so the single Pod gets half of it.",
        }),
      ],
    },
    {
      title: "DELETED, AND CLEANED UP",
      subtitle: "what the finalizer is for",
      body: "You delete the Service. Because of the finalizer, the API server only marks it with a deletionTimestamp. The cloud controller manager sees that and deletes what it created in AWS: the load balancer, which takes its listener with it, then the target group. Only when they are gone does it remove its finalizer, and the Service disappears. Without that finalizer, a Service deleted while the controller was down would leave a load balancer behind, still running and still billed, with nothing in the cluster pointing to it.",
      facts: [
        ["DELETE", "marks the Service · deletionTimestamp"],
        ["CLOUD CONTROLLER", "deletes the NLB · then its target group"],
        ["THEN", "removes its finalizer"],
        ["WITHOUT IT", "an orphaned, billed load balancer"],
      ],
      view: "cluster",
      focus: ["you", "api", "kcm", "cloud", "web-svc"],
      events: [
        ev({
          id: "lb20", at: 3600 * S, src: "kubectl", dst: API, layer: "api", size: "0.2 KB", title: "DELETE THE SERVICE", path: ["you", "api"],
          says: "You delete the Service. It has a finalizer, so it is only marked.",
          info: "DELETE /api/v1/namespaces/default/services/web",
          res: { "web-svc": { kind: "service", name: "Service web", sub: "deleting · finalizer" } },
          decoded: [sec("SERVICE", [["metadata.deletionTimestamp", "set", true], ["metadata.finalizers", "[service.kubernetes.io/load-balancer-cleanup]"], ["NodePort and ClusterIP", "still allocated, for now"]])],
        }),
        ev({
          id: "lb21", at: 3600 * S + 300, src: CCM, dst: AWS, layer: "net", size: "0.8 KB", title: "TEAR DOWN", path: ["kcm", "cloud"],
          says: "The cloud controller manager sees the deletion and removes what it made in AWS.",
          info: "DeleteLoadBalancer · DeleteTargetGroup",
          decoded: [sec("AWS", [["load balancer", `${LB_NAME} · deleted`, true], ["listener :80", "deleted with it"], ["target group", "deleted after · it can't go while in use"]])],
        }),
        ev({
          id: "lb22", at: 3600 * S + 9000, src: CCM, dst: API, layer: "api", size: "0.3 KB", title: "FINALIZER OFF", path: ["kcm", "api"],
          says: "Everything in AWS is gone. The controller removes its finalizer, and the API server removes the Service.",
          info: "PATCH services/web · finalizers []",
          res: { "web-svc": null },
          decoded: [sec("SERVICE WEB", [["finalizers", "[] · removed", true], ["then", "deleted · ClusterIP and NodePort freed"]])],
          note: "If the cloud controller manager is down, the Service stays in Terminating until it comes back. That's the point: the Service is the only record that the load balancer exists.",
        }),
      ],
    },
  ],
  timingNote: "The times show order and scale. How long the cloud takes to make a load balancer varies, often one to three minutes.",
  timing: [
    { value: "t1", label: "Service saved, <pending>", layer: "api", start: 0, duration: 40 },
    { value: "t2", label: "NLB created in AWS", layer: "net", start: 300, duration: 2300 },
    { value: "t3", label: "targets healthy", layer: "net", start: 2600, duration: 92400 },
    { value: "t4", label: "a visitor's request", layer: "net", start: 120 * S, duration: 5 },
    { value: "t5", label: "Local, node-2 out", layer: "drop", start: 600 * S, duration: 30 * S },
    { value: "t6", label: "deleted, LB torn down", layer: "api", start: 3600 * S, duration: 9000 },
  ],
  summary: {
    title: "A CONTROLLER WITH CLOUD KEYS",
    body: "type: LoadBalancer is a request that Kubernetes passes on. The API server gives the Service a ClusterIP and a NodePort on every node. The cloud controller manager makes the actual load balancer in the cloud, points it at that NodePort on every node, and writes the address back into the Service. Traffic enters through a node, and kube-proxy finds the Pod, possibly on another node. Set externalTrafficPolicy: Local to skip that hop and keep the client's address, at the cost of uneven balancing. A finalizer makes sure the cloud resources go when the Service does.",
    facts: [
      ["ADDRESS", "from the cloud · written back to status"],
      ["PATH", "LB → node:NodePort → kube-proxy → Pod"],
      ["LOCAL", "client IP kept · only nodes with Pods"],
      ["NEXT", "Ingress and Gateway API"],
    ],
  },
}
