import type { Lesson, PodLayout } from "../types"
import { ev, layer, sec } from "./helpers"

const API = "kube-apiserver"
const SCHED = "kube-scheduler"
const KCM = "kube-controller-manager"
const CCM = "cloud-controller-manager"
const GCM = "gcp-controller-manager"
const CA = "cluster-autoscaler"
const GKE = "GKE API"
const GCE = "Compute Engine"
const VPC = "VPC network"
const LB = "load balancer"
const K1 = "kubelet · node-1"
const K2 = "kubelet · node-2"
const K3 = "kubelet · node-3"
const KQ9TW = "web-…-kq9tw"
const X2KQP = "web-…-x2kqp"
const NEW_POD = "web-…-r4m8n"

const PROJECT = "kubelearn-demo"
const ZONE = "europe-west1-b"
const POOL = "default-pool"
const PREFIX = "gke-kubelearn-default-pool-3f2a1b9c"
const MIG = `${PREFIX}-grp`
const N1 = `${PREFIX}-x7k2`
const N3 = `${PREFIX}-p9vz`

/** each node runs GKE's own system Pods; web has two Pods on node-1 and one on node-2 */
const RUNNING: PodLayout = { node1: ["other", "other", "v1", "v1"], node2: ["other", "other", "v1", "other"] }

export const howGkeWorks: Lesson = {
  id: "how-gke-works",
  title: "How GKE works",
  subtitle: "Google runs the control plane",
  category: "control",
  seo: {
    title: "How Google Kubernetes Engine (GKE) works",
    description: "What GKE does for you: a control plane in Google's project, nodes as Compute Engine VMs, VPC-native Pod IPs, load balancers, autoscaling and upgrades.",
  },
  actors: ["you", "gke", "gce", "cp", "node1", "node2", "node3", "lb", "visitor", "web-svc"],
  joining: ["node1", "node2"],
  lanes: {
    gcloud: "you", kubectl: "you",
    [GKE]: "GKE API",
    [GCE]: "Google Cloud", [VPC]: "Google Cloud", [LB]: "Google Cloud",
    [API]: "control plane", [SCHED]: "control plane", [KCM]: "control plane", [CCM]: "control plane", [GCM]: "control plane", [CA]: "control plane",
    [K1]: "node-1", [KQ9TW]: "node-1",
    [K2]: "node-2", [X2KQP]: "node-2",
    [K3]: "node-3",
  },
  overview: {
    body: "GKE is Kubernetes with Google doing the parts you would otherwise run yourself. One API call gives you a control plane that runs in a project Google owns, where you can't see or reach its machines. Your nodes are ordinary Compute Engine VMs in an instance group, and each one is given a slice of the VPC's own addresses for its Pods, so no overlay is needed. Follow one cluster from gcloud to a Ready node, a packet between Pods, a load balancer, a new node from the autoscaler and an upgrade nobody had to start.",
    facts: [
      ["GOOGLE RUNS", "API server, etcd, scheduler, controllers, autoscaler"],
      ["YOU RUN", "node pools: Compute Engine VMs · or none, on Autopilot"],
      ["POD IPS", "alias IP ranges in your VPC · no overlay"],
      ["CLUSTER", `kubelearn · ${ZONE} · 2 nodes`],
    ],
  },
  steps: [
    {
      title: "ONE API CALL",
      subtitle: "a control plane in Google's project",
      body: "You don't install anything. gcloud sends one request to the GKE API, container.googleapis.com, and gets back a long-running operation. GKE starts the control plane in a project Google owns, a tenant project: the API server, etcd, the scheduler, the controller manager, and a few controllers only GKE has. You never see those machines, can't SSH to them and don't pay for them as VMs. What you get is an endpoint and the cluster's CA certificate. A zonal cluster like this one has one control plane replica; a regional cluster has one in each of three zones.",
      facts: [
        ["COMMAND", `gcloud container clusters create kubelearn --zone ${ZONE} --num-nodes 2`],
        ["CONTROL PLANE", "in a Google-owned tenant project"],
        ["ENDPOINT", "https://10.0.0.10 · private, in your subnet"],
        ["REPLICAS", "zonal 1 · regional 3, one per zone"],
      ],
      view: "cluster",
      focus: ["you", "gke", "api", "etcd", "kcm", "sched"],
      events: [
        ev({
          id: "gk1", at: 0, src: "gcloud", dst: GKE, layer: "api", size: "1.2 KB", title: "CREATE THE CLUSTER", path: ["you", "gke"],
          says: "gcloud asks the GKE API for a cluster with one node pool of two nodes.",
          info: `POST /v1/projects/${PROJECT}/locations/${ZONE}/clusters`,
          decoded: [
            sec("REQUEST", [["host", "container.googleapis.com"], ["cluster.name", "kubelearn", true], ["nodePools[0]", `${POOL} · initialNodeCount 2 · e2-medium`], ["ipAllocationPolicy.useIpAliases", "true · VPC-native, the default"]]),
            sec("AUTHENTICATED AS", [["you", "your Google account, through gcloud's OAuth token"], ["needs", "the IAM permission container.clusters.create"]]),
            sec("RESPONSE", [["kind", "Operation"], ["operationType", "CREATE_CLUSTER"], ["status", "RUNNING", true]]),
          ],
          note: "gcloud container clusters create-auto makes an Autopilot cluster instead. Google then runs the nodes too: there are no node pools for you to size, and you pay for what your Pods request rather than for VMs.",
        }),
        ev({
          id: "gk2", at: 2000, src: GKE, dst: API, layer: "control", size: " - ", title: "THE CONTROL PLANE STARTS", path: ["gke", "api"],
          says: "GKE starts the control plane in a project you can't see.",
          info: "tenant project · kube-apiserver, etcd, scheduler, controllers",
          decoded: [
            sec("WHERE", [["project", "a tenant project owned by Google", true], ["in your project", "nothing: no VMs, no disks for it"], ["etcd", "run, backed up and restored by Google"]]),
            sec("ONLY ON GKE", [[GCM, "approves node certificates and other Google-specific work"], [CCM, "load balancers and Node addresses, from Compute Engine"], [CA, "runs here, not as a Pod in your cluster"]]),
          ],
        }),
        ev({
          id: "gk3", at: 150000, src: API, dst: GKE, layer: "api", size: "2.0 KB", title: "AN ENDPOINT", path: ["api", "gke"],
          says: "The control plane answers health checks. GKE records its endpoint and CA certificate.",
          info: "endpoint 10.0.0.10 · masterAuth.clusterCaCertificate",
          decoded: [
            sec("CLUSTER", [["endpoint", "10.0.0.10 · port 443", true], ["masterAuth.clusterCaCertificate", "the cluster CA, base64"], ["reached through", "Private Service Connect, from your VPC into Google's"]]),
            sec("YOUR KUBECONFIG", [["written by", "gcloud container clusters get-credentials kubelearn"], ["user", "gke-gcloud-auth-plugin · your Google identity, no client certificate"]]),
          ],
          note: "kubectl sends an OAuth token for your Google account. The API server checks it with Google, and both IAM and RBAC can allow the request.",
        }),
      ],
    },
    {
      title: "A NODE POOL IS AN INSTANCE GROUP",
      subtitle: "VMs from a template",
      body: "A node pool is GKE's name for a managed instance group in Compute Engine, one per zone the pool spans. GKE writes an instance template: the machine type, the Container-Optimized OS image with containerd and the kubelet already on it, metadata that tells the node how to find its cluster, and a request for a /24 alias IP range from the subnet's Pod range. Then it creates the group with a target size of two, and Compute Engine starts two VMs. These are ordinary VMs in your project, billed as VMs, and their names begin with gke-kubelearn-default-pool.",
      facts: [
        ["INSTANCE GROUP", MIG],
        ["IMAGE", "Container-Optimized OS · containerd"],
        ["SUBNET", "10.0.0.0/20 · Pods 10.244.0.0/16 · Services 10.96.0.0/16"],
        ["EACH VM GETS", "a node IP and a /24 alias range for its Pods"],
      ],
      view: "cluster",
      focus: ["gke", "gce", "node1", "node2"],
      events: [
        ev({
          id: "gk4", at: 151000, src: GKE, dst: GCE, layer: "net", size: "3.4 KB", title: "AN INSTANCE TEMPLATE", path: ["gke", "gce"],
          says: "GKE describes the node VM once, as an instance template.",
          info: `instanceTemplates.insert ${PREFIX}`,
          decoded: [
            sec("TEMPLATE", [["machineType", "e2-medium · 2 vCPU · 4 GB"], ["disk image", "cos-… · Container-Optimized OS with containerd"], ["shieldedInstanceConfig", "secure boot · vTPM · integrity monitoring"]]),
            sec("NETWORK INTERFACE", [["subnetwork", "kubelearn · 10.0.0.0/20"], ["aliasIpRanges", "/24 from secondary range gke-kubelearn-pods", true]]),
            sec("METADATA", [["kube-env", "the API server's address, the cluster CA, kubelet flags"], ["cluster-name", "kubelearn"]]),
          ],
        }),
        ev({
          id: "gk5", at: 151500, src: GKE, dst: GCE, layer: "net", size: "0.6 KB", title: "A MANAGED INSTANCE GROUP", path: ["gke", "gce"],
          says: "GKE creates the group from the template and asks for two VMs.",
          info: `instanceGroupManagers.insert ${MIG} · targetSize 2`,
          decoded: [sec("GROUP", [["zone", ZONE], ["instanceTemplate", PREFIX], ["targetSize", "2", true], ["keeps", "two VMs running: one that dies is recreated"]])],
          note: "A regional cluster's pool has one group in each of three zones, so --num-nodes 2 there means six nodes.",
        }),
        ev({
          id: "gk6", at: 156000, src: GCE, dst: K1, layer: "net", size: " - ", title: "NODE-1'S VM", path: ["gce", "node1"],
          says: "Compute Engine starts the first VM, with a node IP and its own range of Pod IPs.",
          info: `${N1} · 10.0.1.11 · alias 10.244.1.0/24`,
          pods: { node1: [] },
          decoded: [sec("VM", [["name", N1, true], ["nic0 primary IP", "10.0.1.11"], ["nic0 alias range", "10.244.1.0/24", true], ["means", "the VPC sends any packet for 10.244.1.0/24 to this VM"]])],
        }),
        ev({
          id: "gk7", at: 156100, src: GCE, dst: K2, layer: "net", size: " - ", title: "NODE-2'S VM", path: ["gce", "node2"],
          says: "And the second, with the next free range.",
          info: `${PREFIX}-m4qd · 10.0.1.12 · alias 10.244.2.0/24`,
          pods: { node2: [] },
          decoded: [sec("VM", [["nic0 primary IP", "10.0.1.12"], ["nic0 alias range", "10.244.2.0/24", true]])],
        }),
      ],
    },
    {
      title: "NODES PROVE WHO THEY ARE",
      subtitle: "a vTPM instead of a bootstrap token",
      body: "Each VM boots and its kubelet reads kube-env from the metadata server, so it knows where the API server is and which CA to trust. It then asks for a client certificate, as every kubelet does, but GKE doesn't hand out bootstrap tokens to prove who is asking. The request is signed by the VM's virtual TPM, and gcp-controller-manager checks with Compute Engine that the VM exists and belongs to this cluster before it approves. The kubelet registers its Node, the controller manager copies the VM's alias range into the Node's Pod CIDR, and GKE's system DaemonSets make the node Ready.",
      facts: [
        ["CONFIG FROM", "the metadata server · kube-env"],
        ["IDENTITY", "the VM's vTPM · Shielded GKE Nodes"],
        ["APPROVED BY", GCM],
        ["POD CIDR", "the VM's alias range"],
      ],
      view: "cluster",
      focus: ["api", "kcm", "gce", "node1", "node2"],
      events: [
        ev({
          id: "gk8", at: 185000, src: K1, dst: K1, layer: "node", size: "4.1 KB", title: "READ KUBE-ENV", path: ["node1", "node1"],
          says: "node-1 reads its cluster settings from the metadata server, a link-local address every VM has.",
          info: "GET http://169.254.169.254/computeMetadata/v1/instance/attributes/kube-env",
          decoded: [
            sec("REQUEST", [["header", "Metadata-Flavor: Google"], ["answered by", "the hypervisor, not anything on the network"]]),
            sec("KUBE-ENV", [["API server", "10.0.0.10"], ["CA_CERT", "the cluster CA", true], ["KUBELET_ARGS", "node labels, max Pods 110, …"]]),
          ],
          note: "Any Pod on the node can reach 169.254.169.254 too. Workload Identity Federation for GKE puts a metadata server of its own in front, which hides kube-env from Pods and gives them their own Google identity rather than the node's.",
        }),
        ev({
          id: "gk9", at: 186000, src: K1, dst: API, layer: "api", size: "2.6 KB", title: "A CSR, SIGNED BY THE TPM", path: ["node1", "api"],
          says: "The kubelet asks for a client certificate, with proof from the VM's virtual TPM of which VM it is.",
          info: "POST /apis/certificates.k8s.io/v1/certificatesigningrequests",
          decoded: [
            sec("SPEC", [["signerName", "kubernetes.io/kube-apiserver-client-kubelet"], ["request", `CN=system:node:${N1}, O=system:nodes`]]),
            sec("PROOF", [["signed by", "a key held in the VM's vTPM", true], ["names", `project ${PROJECT} · zone ${ZONE} · instance ${N1}`]]),
          ],
        }),
        ev({
          id: "gk10", at: 186300, src: GCM, dst: GCE, layer: "control", size: "0.9 KB", title: "IS THIS VM OURS?", path: ["kcm", "gce"],
          says: "gcp-controller-manager checks with Compute Engine that the VM is real and in this cluster's group.",
          info: `instances.get ${N1} · getShieldedInstanceIdentity`,
          decoded: [sec("CHECKS", [["VM exists", "✓"], ["in a node pool of kubelearn", "✓", true], ["TPM signature", "matches the VM's own key ✓", true], ["then", "approves the CSR, and the signer signs it"]])],
          note: "This is what a bootstrap token does on other clusters. Here a stolen token would be worth nothing: only that VM's vTPM can sign for it.",
        }),
        ev({
          id: "gk11", at: 187000, src: K1, dst: API, layer: "api", size: "3.4 KB", title: "REGISTER THE NODE", path: ["node1", "api"],
          says: "With its certificate, the kubelet creates its Node, labeled with its pool and zone.",
          info: `POST /api/v1/nodes  ${N1}`,
          decoded: [
            sec("NODE", [["metadata.name", N1, true], ["spec.providerID", `gce://${PROJECT}/${ZONE}/${N1}`], ["status.addresses", "InternalIP 10.0.1.11"]]),
            sec("LABELS", [["cloud.google.com/gke-nodepool", POOL], ["topology.kubernetes.io/zone", ZONE], ["node.kubernetes.io/instance-type", "e2-medium"]]),
          ],
          note: "In the diagram it keeps the name node-1. On GKE a Node is named after its VM.",
        }),
        ev({
          id: "gk12", at: 187200, src: KCM, dst: API, layer: "control", size: "0.4 KB", title: "POD CIDR FROM THE VM", path: ["kcm", "api"],
          says: "The node IPAM controller reads the VM's alias range from Compute Engine and writes it on the Node.",
          info: `PATCH /api/v1/nodes/${N1}  spec.podCIDR=10.244.1.0/24`,
          decoded: [sec("NODE IPAM", [["mode", "CloudAllocator · the range comes from the VM, not a counter"], ["spec.podCIDR", "10.244.1.0/24", true], ["max Pods", "110 · why each node gets a /24"]])],
        }),
        ev({
          id: "gk13", at: 205000, src: K2, dst: API, layer: "api", size: "1.4 KB", title: "BOTH NODES READY", path: ["node2", "api"],
          says: "node-2 does the same. GKE's system Pods start on both and the nodes turn Ready.",
          info: "Ready=True · 2 nodes",
          pods: { node1: ["other", "other"], node2: ["other", "other"] },
          decoded: [
            sec("SYSTEM PODS, PER NODE", [["kube-proxy", "Services, with iptables"], ["netd or anetd", "the CNI: routes for this node's Pods · anetd with Dataplane V2"], ["konnectivity-agent", "a tunnel from the node to the control plane, for logs, exec and webhooks"], ["fluentbit-gke", "logs to Cloud Logging"]]),
            sec("CONDITIONS", [["Ready", "True", true]]),
          ],
          note: "With Dataplane V2, the default on Autopilot and new Standard clusters, anetd is built on Cilium and its eBPF programs replace kube-proxy.",
        }),
        ev({
          id: "gk14", at: 240000, src: GKE, dst: "gcloud", layer: "api", size: "0.8 KB", title: "OPERATION DONE", path: ["gke", "you"],
          says: "The operation finishes and gcloud writes your kubeconfig.",
          info: "status DONE · kubeconfig entry gke_kubelearn-demo_europe-west1-b_kubelearn",
          decoded: [sec("OPERATION", [["status", "DONE", true], ["took", "about 4 minutes in this run"]]), sec("KUBECONFIG", [["context", `gke_${PROJECT}_${ZONE}_kubelearn`], ["server", "https://10.0.0.10"]])],
        }),
      ],
    },
    {
      title: "NO OVERLAY",
      subtitle: "the VPC knows where every Pod is",
      body: "web is deployed: two Pods on node-1, one on node-2. web-…-kq9tw on node-1 opens a connection to web-…-x2kqp on node-2. On a cluster with flannel, node-1 would wrap the packet in VXLAN, because Pod IPs mean nothing outside a node. On GKE they do: 10.244.2.0/24 is an alias range on node-2's network interface, so Google's VPC already knows where to deliver it. The packet leaves node-1 exactly as the Pod wrote it, with no extra header and no tunnel to set up.",
      facts: [
        ["FROM", `${KQ9TW} · 10.244.1.12 · node-1`],
        ["TO", `${X2KQP} · 10.244.2.17 · node-2`],
        ["ON THE WIRE", "the Pod's own packet · no encapsulation"],
        ["ROUTED BY", "the VPC, from node-2's alias range"],
      ],
      view: "cluster",
      focus: ["node1", "node2"],
      pods: RUNNING,
      events: [
        ev({
          id: "gk15", at: 600000, src: KQ9TW, dst: VPC, layer: "net", size: "74 B", title: "OUT AS IT IS", path: ["node1", "node1"],
          says: "The SYN leaves node-1 with the Pods' own addresses on it.",
          info: "10.244.1.12:41244 → 10.244.2.17:8080 [SYN]",
          frame: [layer("Ethernet", "node-1 → the VPC's gateway", 14), layer("IPv4", "10.244.1.12 → 10.244.2.17", 20), layer("TCP", "41244 → 8080 [SYN]", 40)],
          decoded: [
            sec("ON NODE-1", [["route", "10.244.2.0/24 isn't local · default via 10.0.0.1 on eth0"], ["source NAT", "none: Pod to Pod keeps its address"]]),
            sec("COMPARED WITH FLANNEL", [["outer headers", "none · not 50 bytes of VXLAN", true], ["MTU", "the VPC's full MTU for the Pod"]]),
          ],
        }),
        ev({
          id: "gk16", at: 600001, src: VPC, dst: X2KQP, layer: "net", size: "74 B", title: "THE VPC DELIVERS IT", path: ["node1", "node2"],
          says: "The VPC sees 10.244.2.17 is in node-2's alias range and hands the packet to node-2, which passes it to the Pod.",
          info: "10.244.2.0/24 → nic0 of node-2",
          frame: [layer("Ethernet", "the VPC → node-2", 14), layer("IPv4", "10.244.1.12 → 10.244.2.17", 20), layer("TCP", "41244 → 8080 [SYN]", 40)],
          decoded: [
            sec("VPC", [["alias range", "10.244.2.0/24 · node-2's nic0", true], ["custom routes", "none needed"], ["firewall rules", "checked here, by the VPC, Pod IPs included"]]),
            sec("ON NODE-2", [["route", "10.244.2.17 → the Pod's veth"], ["delivered to", `${X2KQP}:8080`]]),
          ],
          note: "Because Pod IPs are real VPC addresses, VMs outside the cluster, Cloud SQL and peered networks reach Pods directly, and a load balancer can send traffic straight to a Pod.",
        }),
      ],
    },
    {
      title: "A LOAD BALANCER, BY ITSELF",
      subtitle: "the cloud controller manager calls Compute Engine",
      body: "You create Service web with type LoadBalancer. GKE's cloud controller manager, running in the control plane, sees it and builds the front door in Compute Engine: a health check, firewall rules that let visitors and Google's health checkers reach the nodes, and a forwarding rule with a new external address. This is a passthrough load balancer: packets arrive at a node still addressed to 203.0.113.50, and kube-proxy's rules for that address send them on to one of web's Pods.",
      facts: [
        ["SERVICE", "web · type LoadBalancer"],
        ["BUILT BY", `${CCM} · in the control plane`],
        ["IN COMPUTE ENGINE", "forwarding rule · backend · health check · firewall rules"],
        ["EXTERNAL IP", "203.0.113.50"],
      ],
      view: "cluster",
      focus: ["you", "api", "kcm", "gce", "lb", "node1", "node2", "web-svc"],
      pods: RUNNING,
      events: [
        ev({
          id: "gk17", at: 900000, src: "kubectl", dst: API, layer: "api", size: "0.5 KB", title: "TYPE: LOADBALANCER", path: ["you", "api"],
          says: "You create Service web with type LoadBalancer.",
          info: "kubectl expose deployment web --type=LoadBalancer --port=80 --target-port=8080",
          res: { "web-svc": { kind: "service", name: "Service web", sub: "LoadBalancer · <pending>", state: "creating" } },
          decoded: [sec("SPEC", [["type", "LoadBalancer", true], ["ports[0]", "80 → 8080"], ["clusterIP", "10.96.120.15"]])],
        }),
        ev({
          id: "gk18", at: 900200, src: CCM, dst: GCE, layer: "net", size: "2.8 KB", title: "BUILD IT IN COMPUTE ENGINE", path: ["kcm", "gce"],
          says: "The cloud controller manager asks Compute Engine for a health check, firewall rules, a backend and a forwarding rule.",
          info: "healthChecks.insert · firewalls.insert · forwardingRules.insert",
          res: { "web-svc": { kind: "service", name: "Service web", sub: "LoadBalancer · <pending>" } },
          decoded: [
            sec("HEALTH CHECK", [["checks", "every node · HTTP :10256/healthz"], ["answered by", "kube-proxy: is this node fit to take traffic?"]]),
            sec("FIREWALL RULES", [["k8s-fw-…", "0.0.0.0/0 → nodes tcp:80"], ["k8s-…-node-http-hc", "Google's health checkers → nodes tcp:10256"]]),
            sec("FORWARDING RULE", [["IP", "203.0.113.50 · tcp:80", true], ["backend", "the cluster's nodes"]]),
          ],
        }),
        ev({
          id: "gk19", at: 945000, src: CCM, dst: API, layer: "control", size: "0.3 KB", title: "AN ADDRESS", path: ["kcm", "api"],
          says: "The forwarding rule is ready. The address goes into the Service's status.",
          info: "PATCH …/services/web/status  ingress[0].ip=203.0.113.50",
          res: { "web-svc": { kind: "service", name: "Service web", sub: "LoadBalancer · 203.0.113.50", state: "active" } },
          decoded: [sec("STATUS", [["loadBalancer.ingress[0].ip", "203.0.113.50", true], ["kubectl get svc", "EXTERNAL-IP 203.0.113.50"]])],
        }),
        ev({
          id: "gk20", at: 960000, src: "visitor", dst: LB, layer: "net", size: "74 B", title: "A VISITOR", path: ["visitor", "lb"],
          says: "A visitor connects to 203.0.113.50.",
          info: "198.51.100.7:52210 → 203.0.113.50:80 [SYN]",
          frame: [layer("IPv4", "198.51.100.7 → 203.0.113.50", 20), layer("TCP", "52210 → 80 [SYN]", 40)],
          decoded: [sec("FORWARDING RULE", [["matches", "203.0.113.50 tcp:80"], ["picks", "a healthy node, by a hash of the connection"]])],
        }),
        ev({
          id: "gk21", at: 960001, src: LB, dst: K2, layer: "net", size: "74 B", title: "PASSED THROUGH", path: ["lb", "node2"],
          says: "The packet reaches node-2 still addressed to 203.0.113.50. kube-proxy's rules send it to a web Pod.",
          info: "198.51.100.7 → 203.0.113.50:80 · DNAT → 10.244.2.17:8080",
          frame: [layer("IPv4", "198.51.100.7 → 203.0.113.50", 20), layer("TCP", "52210 → 80 [SYN]", 40)],
          decoded: [
            sec("PASSTHROUGH", [["destination", "unchanged · 203.0.113.50", true], ["node accepts it", "the guest agent adds a local route for the address"]]),
            sec("KUBE-PROXY", [["rule", "KUBE-SERVICES · 203.0.113.50:80 → web"], ["DNAT", "→ any web Pod, here 10.244.2.17:8080"]]),
          ],
          note: "An Ingress or Gateway on GKE builds an Application Load Balancer instead, and with container-native load balancing its backends are network endpoint groups of Pod IPs: traffic goes straight to a Pod, skipping kube-proxy, because the VPC can route to Pods.",
        }),
      ],
    },
    {
      title: "GOOGLE'S AUTOSCALER",
      subtitle: "resize the instance group",
      body: "You scale web to four and the new Pod fits on neither node. The scheduler marks it Unschedulable. On GKE the Cluster Autoscaler runs in the control plane, so there is no Deployment of it to install or watch; you turn it on per node pool with a minimum and maximum. It sees the Pod, works out that one more e2-medium would hold it, and asks Compute Engine to resize the pool's instance group from two to three. The new VM joins exactly as the first two did.",
      facts: [
        ["ENABLED WITH", `--enable-autoscaling --min-nodes 1 --max-nodes 5 · per pool`],
        ["RUNS IN", "the control plane · not a Pod you can see"],
        ["ACTS ON", `instance group ${MIG}`],
        ["NEW NODE", "node-3 · 10.0.1.13 · alias 10.244.3.0/24"],
      ],
      view: "cluster",
      focus: ["api", "sched", "kcm", "gce", "node3"],
      pods: RUNNING,
      events: [
        ev({
          id: "gk22", at: 1800000, src: SCHED, dst: API, layer: "drop", size: "0.5 KB", title: "UNSCHEDULABLE", path: ["sched", "api"],
          says: "After kubectl scale, the fourth Pod fits nowhere. The scheduler marks it Unschedulable.",
          info: `${NEW_POD} · 0/2 nodes are available: 2 Insufficient cpu.`,
          decoded: [sec("POD STATUS", [["conditions[PodScheduled]", "False", true], ["reason", "Unschedulable"], ["requests", "cpu 500m · memory 256Mi"]])],
        }),
        ev({
          id: "gk23", at: 1810000, src: CA, dst: GCE, layer: "control", size: "0.4 KB", title: "RESIZE THE GROUP", path: ["kcm", "gce"],
          says: "The autoscaler, in the control plane, asks Compute Engine for a third VM.",
          info: `instanceGroupManagers.resize ${MIG} · 2 → 3`,
          decoded: [
            sec("CLUSTER AUTOSCALER", [["found", `${NEW_POD} · Unschedulable`], ["simulated", "one more e2-medium node · it fits"], ["pool limits", "min 1 · max 5"]]),
            sec("COMPUTE ENGINE", [["targetSize", "3", true]]),
          ],
          note: "With node auto-provisioning, the autoscaler may also create a whole new node pool with a machine type that fits, such as one with a GPU. Autopilot always works that way.",
        }),
        ev({
          id: "gk24", at: 1840000, src: GCE, dst: K3, layer: "net", size: " - ", title: "NODE-3'S VM", path: ["gce", "node3"],
          says: "Compute Engine starts the third VM from the same template.",
          info: `${N3} · 10.0.1.13 · alias 10.244.3.0/24`,
          pods: { node3: [] },
          decoded: [sec("VM", [["name", N3, true], ["nic0 primary IP", "10.0.1.13"], ["nic0 alias range", "10.244.3.0/24", true]])],
        }),
        ev({
          id: "gk25", at: 1880000, src: K3, dst: API, layer: "api", size: "1.4 KB", title: "NODE-3 READY", path: ["node3", "api"],
          says: "The same steps as before: kube-env, a TPM-signed CSR, a Node, system Pods, Ready.",
          info: `${N3} · Ready=True`,
          pods: { node3: ["other", "other"] },
          decoded: [sec("NODE", [["spec.podCIDR", "10.244.3.0/24 · from the VM"], ["Ready", "True", true]])],
        }),
        ev({
          id: "gk26", at: 1880100, src: SCHED, dst: API, layer: "api", size: "0.3 KB", title: "BIND TO NODE-3", path: ["sched", "api"],
          says: "The waiting Pod goes back in the queue and lands on node-3.",
          info: `POST …/pods/${NEW_POD}/binding  target ${N3}`,
          pods: { node3: ["other", "other", "v1"] },
          decoded: [sec("BINDING", [["target.name", N3, true], ["Pod IP", "10.244.3.2 · routable across the VPC at once"]])],
        }),
      ],
    },
    {
      title: "UPGRADES NOBODY STARTED",
      subtitle: "release channels and surge upgrades",
      body: "The cluster is on the Regular release channel, so GKE picks its versions. When a new one reaches the channel, inside a maintenance window you can set, GKE upgrades the control plane first. On this zonal cluster the API is unreachable for a few minutes while its one replica is replaced; a regional cluster replaces its three one at a time. Then it upgrades the nodes by surge: one extra VM on the new version, then one old node cordoned and drained through the Eviction API, honoring PodDisruptionBudgets for up to an hour, then deleted.",
      facts: [
        ["RELEASE CHANNEL", "Regular · Rapid, Stable and Extended also exist"],
        ["ORDER", "control plane first, then node pools"],
        ["NODES", "surge upgrade · maxSurge 1 · maxUnavailable 0"],
        ["DRAIN", "Eviction API · PDBs respected up to 1 hour"],
      ],
      view: "cluster",
      focus: ["gke", "api", "gce", "node1"],
      pods: { ...RUNNING, node3: ["other", "other", "v1"] },
      events: [
        ev({
          id: "gk27", at: 2400000, src: GKE, dst: API, layer: "control", size: " - ", title: "CONTROL PLANE UPGRADE", path: ["gke", "api"],
          says: "GKE replaces the control plane with the new version. etcd's data carries over.",
          info: "1.34 → 1.35 · automatic, from the release channel",
          decoded: [
            sec("UPGRADE", [["from", "1.34"], ["to", "1.35", true], ["started by", "GKE · inside the maintenance window"]]),
            sec("DURING IT", [["zonal cluster", "API unreachable for a few minutes · Pods keep running"], ["regional cluster", "replicas replaced one at a time · no gap"]]),
          ],
          note: "Nodes may lag the control plane by a few minor versions, never lead it. That's why the control plane always goes first.",
        }),
        ev({
          id: "gk28", at: 3000000, src: GKE, dst: GCE, layer: "net", size: "1.1 KB", title: "A SURGE NODE", path: ["gke", "gce"],
          says: "GKE points the instance group at a template for the new version and adds one VM before removing any.",
          info: `instanceGroupManagers.setInstanceTemplate · surge 1`,
          decoded: [sec("NODE POOL UPGRADE", [["new template", "COS image and kubelet for 1.35", true], ["maxSurge", "1 · one extra VM at a time"], ["maxUnavailable", "0 · capacity never drops"]])],
        }),
        ev({
          id: "gk29", at: 3060000, src: GKE, dst: K1, layer: "drop", size: " - ", title: "DRAIN NODE-1", path: ["api", "node1"],
          says: "The surge node is Ready. GKE cordons node-1 and evicts its web Pods, and their ReplicaSet recreates them on the surge node.",
          info: `cordon · evict · ${N1}`,
          pods: { node1: ["other", "other", "terminating", "terminating"] },
          decoded: [
            sec("DRAIN", [["cordon", "spec.unschedulable: true", true], ["evict", "each Pod through the Eviction API · PDBs respected up to 1 hour"], ["DaemonSet Pods", "left until the VM goes"]]),
          ],
          note: "Blue-green upgrades are the other strategy: GKE builds a whole second set of nodes, moves Pods over in batches, and keeps the old ones for a soak time so you can roll back.",
        }),
        ev({
          id: "gk30", at: 3120000, src: GCE, dst: K1, layer: "net", size: " - ", title: "THE NEW NODE TAKES OVER", path: ["gce", "node1"],
          says: "node-1's old VM is deleted. In the diagram the surge node takes its place, running the new version and web's two Pods.",
          info: `instances.delete ${N1} · surge node on 1.35`,
          pods: { node1: ["other", "other", "v1", "v1"] },
          decoded: [
            sec("NODE-1'S PLACE", [["old VM", `${N1} · deleted`, true], ["now", "the surge node, a new VM with a new name, on 1.35"], ["its Pods", "web's two, recreated after the evictions"]]),
            sec("NEXT", [["node-2, node-3", "the same: surge, drain, delete, one at a time"]]),
          ],
        }),
      ],
    },
  ],
  timing: [
    { value: "t1", label: "create request", layer: "api", start: 0, duration: 2000 },
    { value: "t2", label: "control plane starts", layer: "control", start: 2000, duration: 148000 },
    { value: "t3", label: "instance group, VMs boot", layer: "net", start: 151000, duration: 34000 },
    { value: "t4", label: "nodes join, Ready", layer: "api", start: 185000, duration: 20000 },
    { value: "t5", label: "load balancer built", layer: "net", start: 900000, duration: 45000 },
    { value: "t6", label: "autoscaler → node-3 → Pod", layer: "control", start: 1800000, duration: 80100 },
  ],
  timingNote: "Times from one illustrative run. Cluster creation usually takes a few minutes, a load balancer about a minute, and a new node depends on the machine type and image.",
  summary: {
    title: "KUBERNETES, MINUS THE PARTS YOU'D RUN",
    body: "GKE is the same Kubernetes with Google running the parts that need running. The control plane lives in Google's project; you get an endpoint. A node pool is an instance group of Compute Engine VMs that prove who they are with their vTPM. Pod IPs are alias ranges in your VPC, so packets travel without an overlay and load balancers can reach Pods. The cloud controller manager and the autoscaler call Compute Engine for you, and release channels keep the versions moving. On Autopilot, Google runs the nodes as well.",
    facts: [
      ["CONTROL PLANE", "Google's project · upgraded by GKE"],
      ["NODES", "Compute Engine VMs · managed instance groups"],
      ["NETWORK", "VPC-native · alias IP ranges · no overlay"],
      ["NEXT", "Graceful shutdown"],
    ],
  },
}
