/** A broken setup to diagnose: what someone sees, what kubectl says, and the manifest with one fault in it. */
export interface Case {
  id: string
  title: string
  /** where the failure shows, for the list */
  symptom: string
  /** what was reported, in one or two sentences */
  report: string
  /** commands the reader can run, with what they print */
  evidence: { command: string; output: string }[]
  /** the question over the manifest */
  ask: string
  manifest: Line[]
  /** lines that aren't the fault but deserve their own answer, by their trimmed text */
  near: Record<string, string>
  hint: string
  /** the lines that replace the faulty one */
  fix: string[]
  why: string
  /** the lesson step (from 1) that shows the mechanism */
  watch: { lesson: string; step: number }
  /** the page's description in search results: 110 to 160 characters */
  description: string
}

export interface Line {
  text: string
  /** "fault" is the line the fix replaces; "part" belongs to the same mistake and counts as finding it */
  mark?: "fault" | "part"
}

/** Reads a manifest: a line ending in #! holds the fault, and one ending in #~ is part of it. */
function yaml(source: string): Line[] {
  return source
    .replace(/^\n|\n\s*$/g, "")
    .split("\n")
    .map((line) => {
      const [, text, mark] = /^(.*?)(?:\s+#([!~]))?$/.exec(line)!
      return mark ? { text, mark: mark === "!" ? "fault" : "part" } : { text }
    })
}

const print = (output: string) => output.replace(/^\n|\n\s*$/g, "")

export const CASES: Case[] = [
  {
    id: "service-finds-no-pods",
    title: "The Service nobody answers",
    symptom: "Connection refused",
    report: "The web Pods are up and Ready, but every call to the web Service is refused at once.",
    evidence: [
      { command: "kubectl exec busybox -- wget -qO- http://web", output: "wget: can't connect to remote host (10.96.120.15): Connection refused\ncommand terminated with exit code 1" },
      {
        command: "kubectl get pods --show-labels",
        output: print(`
NAME                  READY   STATUS    RESTARTS   AGE   LABELS
busybox               1/1     Running   0          12m   run=busybox
web-6f7c9d8b4-kq9tw   1/1     Running   0          12m   app=web,pod-template-hash=6f7c9d8b4
web-6f7c9d8b4-p8m4z   1/1     Running   0          12m   app=web,pod-template-hash=6f7c9d8b4
web-6f7c9d8b4-x2kqp   1/1     Running   0          12m   app=web,pod-template-hash=6f7c9d8b4`),
      },
      {
        command: "kubectl get endpointslices -l kubernetes.io/service-name=web",
        output: print(`
NAME        ADDRESSTYPE   PORTS     ENDPOINTS   AGE
web-7xk2p   IPv4          <unset>   <unset>     12m`),
      },
    ],
    ask: "Click the line that is wrong.",
    manifest: yaml(`
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector: #~
    app: web-app #!
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: shop/web:1.8.2
          ports:
            - containerPort: 8080
`),
    near: {
      "targetPort: 8080": "The port matches the container. But a port only matters once the Service has a Pod to send to, and its EndpointSlice is empty.",
      "app: web": "This label is consistent within the Deployment, and the Pods carry it. Who else is looking for these Pods?",
      "name: web": "The name is fine: it resolved to 10.96.120.15. The Service exists, it just has nobody behind it.",
    },
    hint: "The EndpointSlice is empty while three Pods are Ready. What decides which Pods end up in it?",
    fix: ["    app: web"],
    why: "A Service finds its Pods by label, and nothing checks that the selector matches any. With no match the EndpointSlice stays empty, and kube-proxy rejects connections to the ClusterIP. That's why the refusal comes at once, without a timeout.",
    watch: { lesson: "pod-calls-service", step: 2 },
    description: "Kubernetes Service connection refused while every Pod is Ready? Read the EndpointSlice and labels, find the faulty line and see why it fails.",
  },
  {
    id: "wrong-target-port",
    title: "Right Pods, wrong door",
    symptom: "Connection refused",
    report: "Same error as a Service with no Pods, but this one has three endpoints and they are all Ready.",
    evidence: [
      { command: "kubectl exec busybox -- wget -qO- http://web", output: "wget: can't connect to remote host (10.96.120.15): Connection refused\ncommand terminated with exit code 1" },
      {
        command: "kubectl get endpointslices -l kubernetes.io/service-name=web",
        output: print(`
NAME        ADDRESSTYPE   PORTS   ENDPOINTS                             AGE
web-7xk2p   IPv4          80      10.244.1.12,10.244.2.17,10.244.2.18   12m`),
      },
      { command: "kubectl logs deploy/web", output: "Found 3 pods, using pod/web-6f7c9d8b4-kq9tw\nweb 1.8.2 listening on 0.0.0.0:8080" },
    ],
    ask: "Click the line that is wrong.",
    manifest: yaml(`
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
  ports:
    - port: 80
      targetPort: 80 #!
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: shop/web:1.8.2
          ports:
            - containerPort: 8080
`),
    near: {
      "- port: 80": "This is the port callers use on the Service's own address. They called port 80, so it's right.",
      "- containerPort: 8080": "This matches what the app logs. It's also only documentation: leaving it out would change nothing.",
      "app: web": "The selector works: the EndpointSlice has three addresses.",
    },
    hint: "Compare the port in the EndpointSlice with the port in the app's log.",
    fix: ["      targetPort: 8080"],
    why: "port is what callers dial and targetPort is where the packet goes. kube-proxy rewrote each packet to a Pod's port 80, where nothing listens, so the Pod's own kernel refused it. An EndpointSlice says which Pods are Ready, not whether the port is right.",
    watch: { lesson: "pod-calls-service", step: 3 },
    description: "Endpoints exist but the Kubernetes Service still refuses connections. Tell port, targetPort and containerPort apart and fix the wrong one.",
  },
  {
    id: "cpu-without-the-m",
    title: "Nothing fits this Pod",
    symptom: "Pending",
    report: "A small API has been Pending since it was deployed. Both nodes are nearly idle.",
    evidence: [
      { command: "kubectl get pods", output: "NAME                   READY   STATUS    RESTARTS   AGE\napi-5b9d7f6c4d-r4v8n   0/1     Pending   0          9m" },
      { command: "kubectl describe pod api-5b9d7f6c4d-r4v8n | grep -A3 Events", output: "Events:\n  Type     Reason            Age   From               Message\n  ----     ------            ----  ----               -------\n  Warning  FailedScheduling  9m    default-scheduler  0/2 nodes are available: 2 Insufficient cpu. preemption: 0/2 nodes are available: 2 Preemption is not helpful for scheduling." },
      { command: "kubectl get nodes -o custom-columns=NAME:.metadata.name,CPU:.status.allocatable.cpu", output: "NAME     CPU\nnode-1   4\nnode-2   4" },
    ],
    ask: "Click the line that is wrong.",
    manifest: yaml(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 1
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
        - name: api
          image: shop/api:2.4.0
          resources:
            requests:
              cpu: 500 #!
              memory: 256Mi
            limits:
              memory: 256Mi
`),
    near: {
      "memory: 256Mi": "256Mi is modest, and the scheduler complained about CPU, not memory.",
      "replicas: 1": "One replica is one Pod, and that one Pod doesn't fit anywhere.",
      "requests:": "Requests are the right place to look. Which of the two is out of proportion?",
    },
    hint: "Each node has 4 CPUs to give. How many does this Pod ask for?",
    fix: ["              cpu: 500m"],
    why: "CPU is counted in whole cores, and m means a thousandth of one. 500m is half a core; 500 is five hundred cores. It's a valid number, so the API server accepts it, and only the scheduler finds out that no node is that big.",
    watch: { lesson: "pending-pod", step: 6 },
    description: "A Kubernetes Pod stuck Pending with Insufficient cpu on idle nodes. Read the scheduler's message and find the one wrong character.",
  },
  {
    id: "memory-in-millibytes",
    title: "Stuck before it started",
    symptom: "ContainerCreating",
    report: "The Pod got a node at once, but its container is never created. An error says there is no space left, and the node's disk is half empty.",
    evidence: [
      { command: "kubectl get pods", output: "NAME                     READY   STATUS              RESTARTS   AGE\nworker-7c5f9b6d8-m2x7q   0/1     ContainerCreating   0          4m" },
      {
        command: "kubectl get events --field-selector involvedObject.name=worker-7c5f9b6d8-m2x7q,type=Warning -o custom-columns=REASON:.reason,MESSAGE:.message | tail -1",
        output: 'FailedMount   (combined from similar events): MountVolume.SetUp failed for volume "kube-api-access-69h5j" : write /var/lib/kubelet/pods/.../kube-api-access-69h5j/.../token: no space left on device',
      },
      { command: "kubectl apply -f worker.yaml", output: 'Warning: spec.template.spec.containers[0].resources.limits[memory]: fractional byte value "512m" is invalid, must be an integer\ndeployment.apps/worker created' },
    ],
    ask: "Click the line that is wrong.",
    manifest: yaml(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: worker
spec:
  replicas: 1
  selector:
    matchLabels:
      app: worker
  template:
    metadata:
      labels:
        app: worker
    spec:
      containers:
        - name: worker
          image: shop/worker:1.3.0
          command: ["node", "worker.js"]
          resources:
            requests:
              cpu: 250m
            limits: #~
              memory: 512m #!
`),
    near: {
      "cpu: 250m": "For CPU, m is right: 250 thousandths of a core. Does it mean the same thing for memory?",
      'command: ["node", "worker.js"]': "A bad command fails later, when the container starts. This Pod is still waiting for a volume, and no container exists yet.",
      "image: shop/worker:1.3.0": "The kubelet sets up the volumes first and pulls the image after that. It hasn't got as far as the image.",
    },
    hint: "Read the warning that kubectl apply printed. What is a fraction of a byte doing there?",
    fix: ["              memory: 512Mi"],
    why: "m always means a thousandth, for memory too, so 512m is about half a byte. The volume that holds the Pod's ServiceAccount token lives in memory, and the kubelet makes it no bigger than the Pod's memory limit. The token doesn't fit, so no container is ever created. A Pod without that volume fails right after, when the runtime tries to start it. Memory wants Mi or Gi.",
    watch: { lesson: "oom-killed", step: 1 },
    description: "A Pod stuck in ContainerCreating with 'no space left on device' on a node with free disk. Find out what the m suffix means for Kubernetes memory.",
  },
  {
    id: "impatient-liveness-probe",
    title: "Restarted while still starting",
    symptom: "CrashLoopBackOff",
    report: "The app needs about 40 seconds to load its catalog. On a laptop it always starts. In the cluster it never does.",
    evidence: [
      { command: "kubectl get pods", output: "NAME                       READY   STATUS             RESTARTS      AGE\ncatalog-84d6c7b9f5-j6wtz   0/1     CrashLoopBackOff   6 (42s ago)   4m17s" },
      { command: "kubectl logs catalog-84d6c7b9f5-j6wtz --previous", output: "loading catalog ... 10%\nloading catalog ... 20%\nloading catalog ... 30%\nSIGTERM received, stopping" },
      {
        command: "kubectl get events --field-selector involvedObject.name=catalog-84d6c7b9f5-j6wtz -o custom-columns=TYPE:.type,REASON:.reason,MESSAGE:.message | grep -i liveness",
        output: print(`
Warning   Unhealthy   Liveness probe failed: Get "http://10.244.1.14:8080/healthz": dial tcp 10.244.1.14:8080: connect: connection refused
Normal    Killing     Container catalog failed liveness probe, will be restarted`),
      },
    ],
    ask: "Something is missing. Click the block that needs it.",
    manifest: yaml(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: catalog
spec:
  replicas: 1
  selector:
    matchLabels:
      app: catalog
  template:
    metadata:
      labels:
        app: catalog
    spec:
      containers:
        - name: catalog
          image: shop/catalog:3.0.1
          ports:
            - containerPort: 8080
          readinessProbe:
            httpGet: { path: /ready, port: 8080 }
            periodSeconds: 5
          livenessProbe: #!
            httpGet: { path: /healthz, port: 8080 } #~
            periodSeconds: 5 #~
            failureThreshold: 3 #~
`),
    near: {
      "readinessProbe:": "A failing readiness probe only keeps traffic away. It never restarts anything.",
      "httpGet: { path: /ready, port: 8080 }": "A failing readiness probe only keeps traffic away. It never restarts anything.",
      "- containerPort: 8080": "The port is right. Nothing listens on it yet, because the app is still loading.",
    },
    hint: "The app was stopped with SIGTERM at 30%. Who sends that, and how long did they wait?",
    fix: [
      "          startupProbe:",
      "            httpGet: { path: /healthz, port: 8080 }",
      "            periodSeconds: 5",
      "            failureThreshold: 24",
      "          livenessProbe:",
    ],
    why: "Three failures, five seconds apart, and the kubelet restarts a container that was only slow. A startupProbe holds the other probes back until it passes once, here for up to two minutes. After that the liveness probe can stay strict. A long initialDelaySeconds also works, but it makes every start wait that long.",
    watch: { lesson: "probes-restarts", step: 4 },
    description: "A slow Kubernetes app that never finishes starting: the liveness probe kills it first. Read the events and add the probe that is missing.",
  },
  {
    id: "config-in-another-namespace",
    title: "The ConfigMap that exists",
    symptom: "CreateContainerConfigError",
    report: "Kubernetes says the ConfigMap isn't there. You can see it with your own eyes.",
    evidence: [
      { command: "kubectl get pods -n production", output: "NAME                   READY   STATUS                       RESTARTS   AGE\nweb-79b5c8d4f6-hq5ds   0/1     CreateContainerConfigError   0          3m" },
      { command: "kubectl describe pod -n production web-79b5c8d4f6-hq5ds | tail -1", output: '  Warning  Failed  12s (x15 over 3m)  kubelet  spec.containers{web}: Error: configmap "web-settings" not found' },
      { command: "kubectl get configmaps -A | grep web-settings", output: "staging       web-settings   2      6d" },
    ],
    ask: "Click the line that is wrong.",
    manifest: yaml(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: web-settings
  namespace: staging #!
data:
  THEME: dark
  LOG_LEVEL: info
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  namespace: production
spec:
  replicas: 1
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: shop/web:1.8.2
          envFrom:
            - configMapRef:
                name: web-settings
`),
    near: {
      "name: web-settings": "The names match exactly. A name is only half of an object's address, though.",
      "- configMapRef:": "The reference is written correctly. Notice what it has no field for.",
      "namespace: production": "The web app is meant to run in production. What about the thing it needs?",
    },
    hint: "Where does the kubelet look for a ConfigMap that a Pod refers to by name alone?",
    fix: ["  namespace: production"],
    why: "A Pod can only use ConfigMaps and Secrets from its own namespace, and configMapRef has no field to say otherwise. Each namespace needs its own copy. The kubelet keeps retrying, so the Pod starts by itself soon after the ConfigMap appears.",
    watch: { lesson: "configmaps-secrets", step: 2 },
    description: "CreateContainerConfigError says the ConfigMap is not found, yet kubectl shows it. Find out where Kubernetes looks and fix the manifest.",
  },
  {
    id: "policy-blocks-dns",
    title: "The database has no address",
    symptom: "EAI_AGAIN",
    report: "Since the api Pods got an egress policy that allows only Postgres, they can't reach Postgres.",
    evidence: [
      { command: "kubectl logs deploy/api", output: "Found 2 pods, using pod/api-79b8fcfd49-2cx86\nError: getaddrinfo EAI_AGAIN postgres.default.svc.cluster.local\n    at GetAddrInfoReqWrap.onlookup [as oncomplete] (node:dns:111:26)" },
      { command: "kubectl get pods -l app=postgres", output: "NAME         READY   STATUS    RESTARTS   AGE\npostgres-0   1/1     Running   0          40d" },
      { command: "kubectl exec deploy/api -- nc -zv 10.244.2.31 5432", output: "10.244.2.31 (10.244.2.31:5432) open" },
    ],
    ask: "Something is missing. Click the line it belongs under.",
    manifest: yaml(`
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: api-egress
spec:
  podSelector:
    matchLabels:
      app: api
  policyTypes:
    - Egress
  egress: #!
    - to:
        - podSelector:
            matchLabels:
              app: postgres
      ports:
        - protocol: TCP
          port: 5432
`),
    near: {
      "app: postgres": "This rule works: a connection straight to the Pod's IP address goes through.",
      "port: 5432": "Port 5432 is open, as the nc test shows. The app fails one step before it.",
      "- Egress": "This is what makes the policy an allow-list for outgoing traffic. That's the intention, so the list has to be complete.",
      "app: api": "The policy selects the right Pods. They are the ones that broke.",
    },
    hint: "The connection by IP address works and the one by name doesn't. What has to happen before the app knows the address?",
    fix: [
      "  egress:",
      "    - to:",
      "        - namespaceSelector:",
      "            matchLabels:",
      "              kubernetes.io/metadata.name: kube-system",
      "          podSelector:",
      "            matchLabels:",
      "              k8s-app: kube-dns",
      "      ports:",
      "        - { protocol: UDP, port: 53 }",
      "        - { protocol: TCP, port: 53 }",
    ],
    why: "Once a policy selects a Pod for egress, everything not listed is dropped, and that includes the DNS query to CoreDNS. The app waits for an answer that never comes and never tries Postgres. Nearly every egress policy needs a rule for port 53, over both UDP and TCP.",
    watch: { lesson: "dns-in-cluster", step: 2 },
    description: "getaddrinfo EAI_AGAIN after adding a Kubernetes egress NetworkPolicy: the database is reachable by IP but not by name. Find the missing rule.",
  },
  {
    id: "binding-to-a-stranger",
    title: "Permission granted, to someone else",
    symptom: "403 Forbidden",
    report: "The deployer in namespace ci has a Role and a RoleBinding for production, and still isn't allowed to list Pods there.",
    evidence: [
      { command: "kubectl logs -n ci job/deploy", output: 'Error from server (Forbidden): pods is forbidden: User "system:serviceaccount:ci:deployer" cannot list resource "pods" in API group "" in the namespace "production"' },
      { command: "kubectl auth can-i list pods -n production --as system:serviceaccount:ci:deployer", output: "no" },
      { command: "kubectl auth can-i list pods -n production --as system:serviceaccount:production:deployer", output: "yes" },
    ],
    ask: "Click the line that is wrong.",
    manifest: yaml(`
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: deployer
  namespace: production
rules:
  - apiGroups: [""]
    resources: ["pods"]
    verbs: ["get", "list", "watch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: deployer
  namespace: production
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: deployer
subjects:
  - kind: ServiceAccount
    name: deployer
    namespace: production #!
`),
    near: {
      "  namespace: production": "The Role and the RoleBinding belong where the permission applies, and that is production.",
      'verbs: ["get", "list", "watch"]': "list is in there. The Role is fine: another account can use it.",
      '- apiGroups: [""]': "The empty string is the core API group, which is where Pods are.",
      "name: deployer": "Every name here is right. But a ServiceAccount's full name has two parts.",
      "- kind: ServiceAccount": "The kind is right. Read on: which ServiceAccount?",
    },
    hint: "Compare the user in the error message with the account that the binding names.",
    fix: ["    namespace: ci"],
    why: "A ServiceAccount is known by namespace and name together. The binding grants the Role to production's deployer, which nobody uses and may not even exist: RBAC doesn't check. The caller is ci's deployer, no rule covers it, and RBAC denies whatever no rule allows.",
    watch: { lesson: "rbac-tokens", step: 1 },
    description: "A Role and RoleBinding exist, but the ServiceAccount still gets 403 Forbidden. Use kubectl auth can-i and find the wrong line.",
  },
  {
    id: "autoscaler-without-a-number",
    title: "An autoscaler that can't count",
    symptom: "<unknown>/60%",
    report: "Under full load the web app stays at two Pods. The autoscaler exists, and metrics-server works.",
    evidence: [
      { command: "kubectl get hpa", output: "NAME   REFERENCE        TARGETS              MINPODS   MAXPODS   REPLICAS   AGE\nweb    Deployment/web   cpu: <unknown>/60%   2         10        2          25m" },
      { command: "kubectl top pods", output: "NAME                  CPU(cores)   MEMORY(bytes)\nweb-6f7c9d8b4-kq9tw   912m         88Mi\nweb-6f7c9d8b4-p8m4z   897m         91Mi" },
      { command: "kubectl describe hpa web | grep ScalingActive", output: "  ScalingActive  False   FailedGetResourceMetric  the HPA was unable to compute the replica count: failed to get cpu utilization: missing request for cpu in container web of Pod web-6f7c9d8b4-kq9tw" },
    ],
    ask: "Something is missing. Click the block it belongs in.",
    manifest: yaml(`
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: web
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: web
  minReplicas: 2
  maxReplicas: 10
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 60
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: shop/web:1.8.2
          resources: #~
            requests: #!
              memory: 128Mi
            limits:
              memory: 256Mi
`),
    near: {
      "averageUtilization: 60": "60% is a sensible target. 60% of what?",
      "type: Utilization": "Utilization is a percentage of something. That something is missing. (AverageValue, a fixed amount per Pod, wouldn't need it.)",
      "maxReplicas: 10": "There is room to grow. The autoscaler never gets as far as deciding to.",
      "limits:": "A CPU limit would help by accident, because a missing request is copied from the limit. The autoscaler itself divides by something else.",
      "memory: 128Mi": "You're in the right block. What else should it hold?",
    },
    hint: "Utilization is usage divided by something. kubectl top shows the usage.",
    fix: ["            requests:", "              cpu: 250m"],
    why: "CPU utilization is usage divided by the container's request. With no request there is nothing to divide by, so the HPA reports <unknown> and leaves the replica count alone. Every container in the Pod needs a CPU request, sidecars too, unless the Pod sets one for all of them.",
    watch: { lesson: "autoscaling", step: 2 },
    description: "A Kubernetes HPA stuck at <unknown>/60% under full load, though metrics-server works. Read its status and find what the Deployment lacks.",
  },
  {
    id: "missing-pull-secret",
    title: "Almost the right key",
    symptom: "ImagePullBackOff",
    report: "The image is in the private registry, and the login is in the cluster. The node still can't pull it.",
    evidence: [
      { command: "kubectl get pods", output: "NAME                      READY   STATUS             RESTARTS   AGE\nbilling-6c8d5b7f9-w9k2c   0/1     ImagePullBackOff   0          2m" },
      {
        command: "kubectl get events --field-selector involvedObject.name=billing-6c8d5b7f9-w9k2c,type=Warning -o custom-columns=TYPE:.type,REASON:.reason,MESSAGE:.message",
        output: print(`
TYPE      REASON                            MESSAGE
Warning   Failed                            Failed to pull image "registry.example.com/shop/billing:4.1.0": ... pull access denied, repository does not exist or may require authorization: authorization failed: no basic auth credentials
Warning   Failed                            Error: ErrImagePull
Warning   FailedToRetrieveImagePullSecret   Unable to retrieve some image pull secrets (registry-creds); attempting to pull the image may not succeed.
Warning   Failed                            Error: ImagePullBackOff`),
      },
      { command: "kubectl get secrets", output: "NAME            TYPE                             DATA   AGE\nregistry-cred   kubernetes.io/dockerconfigjson   1      30d" },
    ],
    ask: "Click the line that is wrong.",
    manifest: yaml(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: billing
spec:
  replicas: 1
  selector:
    matchLabels:
      app: billing
  template:
    metadata:
      labels:
        app: billing
    spec:
      imagePullSecrets: #~
        - name: registry-creds #!
      containers:
        - name: billing
          image: registry.example.com/shop/billing:4.1.0
          imagePullPolicy: IfNotPresent
`),
    near: {
      "image: registry.example.com/shop/billing:4.1.0": "The error allows for a wrong name, but it ends with no basic auth credentials: the node had no login to send.",
      "imagePullPolicy: IfNotPresent": "The policy decides when to pull. Here the pull was tried, and the registry refused it.",
    },
    hint: "One of the events names a Secret. Compare that name with the list of Secrets, letter by letter.",
    fix: ["        - name: registry-cred"],
    why: "A missing pull Secret doesn't stop the kubelet. It tries the pull without a login, and the registry refuses. The error you notice first is that refusal, and it even suggests that the image may not exist. The real cause is in an event of its own, FailedToRetrieveImagePullSecret.",
    watch: { lesson: "image-pull", step: 1 },
    description: "ImagePullBackOff with 'pull access denied', though the registry Secret exists. Read all of the Pod's events and find the line that is wrong.",
  },
  {
    id: "budget-with-no-slack",
    title: "The node that won't drain",
    symptom: "Eviction refused",
    report: "Node maintenance has been stuck for an hour. The drain repeats the same line every five seconds.",
    evidence: [
      { command: "kubectl drain node-2 --ignore-daemonsets", output: 'node/node-2 cordoned\nWarning: ignoring DaemonSet-managed Pods: kube-system/kube-proxy-vw2jf\nevicting pod default/web-6f7c9d8b4-p8m4z\nerror when evicting pods/"web-6f7c9d8b4-p8m4z" -n "default" (will retry after 5s): Cannot evict pod as it would violate the pod\'s disruption budget.' },
      { command: "kubectl get pdb", output: "NAME   MIN AVAILABLE   MAX UNAVAILABLE   ALLOWED DISRUPTIONS   AGE\nweb    3               N/A               0                     90d" },
      { command: "kubectl get deploy web", output: "NAME   READY   UP-TO-DATE   AVAILABLE   AGE\nweb    3/3     3            3           90d" },
    ],
    ask: "Click the line that is wrong.",
    manifest: yaml(`
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: web
spec:
  minAvailable: 3 #!
  selector:
    matchLabels:
      app: web
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3 #~
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: shop/web:1.8.2
`),
    near: {
      "app: web": "The selector is right: the budget counts exactly the web Pods.",
      "kind: PodDisruptionBudget": "Deleting the budget would let the drain through, and also let it take all the Pods down at once.",
    },
    hint: "Three Pods exist. How many may be missing while a node is being emptied?",
    fix: ["  maxUnavailable: 1"],
    why: "minAvailable 3 with 3 replicas allows zero disruptions, so every eviction is refused, for as long as you keep trying. The replacement never comes either, because it's only created once a Pod is gone. maxUnavailable: 1 keeps working when the replica count changes. A fourth replica would unblock it too.",
    watch: { lesson: "draining-a-node", step: 5 },
    description: "kubectl drain hangs: cannot evict pod as it would violate the pod's disruption budget. Work out the numbers and fix the budget's manifest.",
  },
  {
    id: "shell-swallows-sigterm",
    title: "Thirty seconds to say goodbye",
    symptom: "Slow shutdown, cut requests",
    report: "The app knows how to finish its requests and exit on SIGTERM. In the cluster each Pod takes 30 seconds to go, and requests get cut.",
    evidence: [
      { command: "kubectl exec web-5d8f6c9b7-t4c8k -- ps -eo pid,user,args", output: "    PID USER     COMMAND\n      1 node     /bin/sh -c node migrate.js && node server.js\n     18 node     node server.js\n     25 node     ps -eo pid,user,args" },
      { command: "time kubectl delete pod web-5d8f6c9b7-t4c8k", output: 'pod "web-5d8f6c9b7-t4c8k" deleted from default namespace\n\nreal    0m30.754s\nuser    0m0.049s\nsys     0m0.018s' },
      { command: "kubectl logs -f web-5d8f6c9b7-t4c8k   # left running during the delete", output: "migrations: nothing to do\nlistening on 0.0.0.0:8080, will drain on SIGTERM" },
      { command: "kubectl get pod web-5d8f6c9b7-t4c8k -w -o custom-columns='EXIT CODE:.status.containerStatuses[0].state.terminated.exitCode'   # left running too", output: "EXIT CODE\n<none>\n<none>\n137" },
    ],
    ask: "Click the line that is wrong.",
    manifest: yaml(`
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      terminationGracePeriodSeconds: 30
      containers:
        - name: web
          image: shop/web:1.8.2-bookworm
          command: ["/bin/sh", "-c"] #~
          args: ["node migrate.js && node server.js"] #!
          ports:
            - containerPort: 8080
`),
    near: {
      "terminationGracePeriodSeconds: 30": "This is why it takes 30 seconds and not longer. More time wouldn't help an app that never hears it should stop.",
      "image: shop/web:1.8.2-bookworm": "The image is fine, though the shell in it plays a part. What does the Pod run as process 1?",
    },
    hint: "SIGTERM goes to process 1 in the container. Which program is that?",
    fix: ['          args: ["node migrate.js && exec node server.js"]'],
    why: "SIGTERM goes to process 1, here the shell. As process 1 it ignores a signal it has no handler for, and it doesn't pass it on, so the app never hears it. After the grace period everything gets SIGKILL. exec replaces the shell with node, which becomes process 1 and gets the signal. Some shells do that by themselves for the last command, such as bash and the one in Alpine, but Debian's sh doesn't. So write the exec. The migration would be better off in an init container.",
    watch: { lesson: "graceful-shutdown", step: 4 },
    description: "Kubernetes Pods take 30 seconds to stop and exit with 137, though the app handles SIGTERM. Look at process 1 and find the line to change.",
  },
]

export const caseById = (id: string) => CASES.find((c) => c.id === id)

/** The manifest once the fix is in, as [text, added] pairs. */
export const fixed = (c: Case) =>
  c.manifest.flatMap((line) => (line.mark === "fault" ? c.fix.map((text) => ({ text, added: text !== line.text })) : [{ text: line.text, added: false }]))

/** What to say about a line that isn't the fault. */
export const answerFor = (c: Case, line: Line) =>
  // the same text can stand at two depths and mean two things, so an exact match goes first
  c.near[line.text] ?? c.near[line.text.trim()] ?? null
