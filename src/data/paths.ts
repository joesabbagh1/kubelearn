/** Lessons in an order worth following, for one goal. */
export interface Path {
  id: string
  title: string
  /** who it is for and what they can do after it */
  goal: string
  /** lesson ids, first to last */
  lessons: string[]
}

export const PATHS: Path[] = [
  {
    id: "first-steps",
    title: "From kubectl apply to a running app",
    goal: "Start here. What happens between your command and the first answered request.",
    lessons: ["deploy-an-app", "image-pull", "starting-a-container", "configmaps-secrets", "probes-restarts", "pod-calls-service", "request-finds-pod", "rolling-update"],
  },
  {
    id: "packets",
    title: "Follow the packet",
    goal: "From one bridge on one node to a service mesh, each lesson adding one layer to the last.",
    lessons: ["pod-to-pod-same-node", "pod-to-pod-across-nodes", "pod-calls-service", "dns-in-cluster", "loadbalancer-service", "ingress-gateway", "network-policy", "cilium-ebpf", "service-mesh-istio"],
  },
  {
    id: "debugging",
    title: "When something breaks",
    goal: "The failures you will be paged for, and where the cluster writes down the reason.",
    lessons: ["logs-exec-port-forward", "pending-pod", "probes-restarts", "oom-killed", "graceful-shutdown", "node-goes-dark", "stuck-namespace"],
  },
  {
    id: "control-plane",
    title: "Inside the control plane",
    goal: "How a set of small loops keeps a cluster the way you described it.",
    lessons: ["list-and-watch", "reconcile-loops", "operator-crd", "the-scheduler", "priority-preemption", "node-joins", "draining-a-node", "upgrading-the-cluster", "etcd-backup-restore"],
  },
  {
    id: "production",
    title: "Ship and scale",
    goal: "Releases you can take back, numbers you can trust, and replicas that follow the load.",
    lessons: ["helm-install", "argocd-gitops", "canary-rollout", "prometheus-scrape", "autoscaling", "keda-scale-to-zero", "statefulset-storage"],
  },
  {
    id: "security",
    title: "Lock it down",
    goal: "Who may do what, what may run, and how you find out when something slips through.",
    lessons: ["rbac-tokens", "network-policy", "tenant-quotas", "kyverno-policies", "signed-images", "vault-agent-injector", "cert-manager-tls", "falco-alerts"],
  },
]

export const pathById = (id: string | null) => PATHS.find((p) => p.id === id)
