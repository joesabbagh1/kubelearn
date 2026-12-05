import type { Lesson, Resource } from "../types"
import { ev, sec } from "./helpers"

const API = "kube-apiserver"
const KCM = "kube-controller-manager"
const INJECTOR = "vault-agent-injector"
const VAULT = "Vault"
const INIT = "vault-agent-init"
const SIDE = "vault-agent"
const APP = "web"
const VSO = "vault-secrets-operator"
const VAULT_URL = "https://vault.kubelearn.internal:8200"
const K8S_HOST = "https://10.0.0.10:6443"
const TOKEN_PATH = "/var/run/secrets/kubernetes.io/serviceaccount/token"
const SECRET_PATH = "secret/data/web/db"
const FILE = "/vault/secrets/db-config"
const POLICY = "web-db-read"
const POD = "web-6f7c9d8b4-x2kqp"
const PASSWORD = "pg-9f3a7c2e5b8d"
const TOKEN = "hvs.7d4e9b…"
const TEMPLATE = '{{ with secret "secret/data/web/db" }}{{ range $k, $v := .Data }}{{ $k }}: {{ $v }}'

const secret = (sub: string, state?: Resource["state"]): Resource => ({ kind: "secret", name: "Secret web-db", sub, state })

export const vaultAgentInjector: Lesson = {
  id: "vault-agent-injector",
  title: "A Pod gets a secret from Vault",
  subtitle: "Kubernetes auth and the Vault agent",
  category: "security",
  seo: {
    title: "How Vault gets a secret into a Kubernetes Pod",
    description: "How Vault Agent Injector works: a webhook adds two containers, the agent logs in with the Pod's ServiceAccount token, Vault checks it, and a file appears.",
  },
  actors: ["you", "cp", "node1", "node2", "vault", "app-secret"],
  opens: { node2: "vault" },
  pods: { node1: ["other", "v1"], node2: ["other", "v1", "v1"] },
  lanes: {
    kubectl: "you", "vault cli": "you",
    [API]: "control plane", [KCM]: "control plane",
    [INJECTOR]: "injector",
    [VAULT]: "Vault",
    [INIT]: "vault agent", [SIDE]: "vault agent",
    [APP]: "web",
    [VSO]: "the operator",
    "serviceaccount/token": "vault agent", "db-config": "web", "kubelet · node-2": "node-2",
  },
  overview: {
    body: "So far a secret reached a Pod through a Kubernetes Secret: base64 in etcd, readable by anyone allowed to read Secrets. Vault keeps secrets outside the cluster and hands them out only against a token it issued itself. The Agent Injector is what gets one into a Pod: a webhook that quietly adds two small containers, one to fetch the secret before the app starts and one to keep it fresh. Follow the database password from Vault to a file the web app reads, through the check Vault makes with the API server, and meet the Secrets Operator, which takes another road.",
    facts: [
      ["VAULT", "v2.2 · Kubernetes auth · KV version 2"],
      ["INJECTOR", "vault-k8s 1.8 · a webhook on node-1"],
      ["THE POD GETS", `${FILE} · in memory`],
      ["THE APP NEVER GETS", "a Vault token"],
    ],
  },
  steps: [
    {
      title: "THE GROUNDWORK",
      subtitle: "a reviewer, a role and a secret",
      body: "Three things are set up before any Pod is involved. First, a way for Vault to ask the cluster about tokens: a ServiceAccount, vault-reviewer, bound to the built-in ClusterRole system:auth-delegator, which allows one thing, creating TokenReviews. Vault is told where the cluster's API server is and given that ServiceAccount's token. Second, on Vault's side, a role that says which ServiceAccounts may log in, and for how long. Third, the secret itself, in Vault's key-value engine, where every write is a new version.",
      facts: [
        ["REVIEWER", "ServiceAccount vault-reviewer · system:auth-delegator"],
        ["ROLE", "ServiceAccounts named web, in default"],
        ["TOKEN", `policies ${POLICY} · 1 h`],
        ["SECRET", "secret/web/db · version 3"],
      ],
      view: "cluster",
      focus: ["you", "api", "vault"],
      events: [
        ev({
          id: "vl1", at: 0, src: "kubectl", dst: API, layer: "api", size: "0.5 KB", title: "GIVE VAULT A WAY TO CHECK TOKENS", path: ["you", "api"],
          says: "You bind a ServiceAccount for Vault to a role that lets it ask whether a token is real.",
          info: "kubectl create clusterrolebinding vault-reviewer --clusterrole=system:auth-delegator --serviceaccount=vault:vault-reviewer",
          decoded: [
            sec("CLUSTERROLE SYSTEM:AUTH-DELEGATOR", [["create", "tokenreviews · authentication.k8s.io"], ["create", "subjectaccessreviews · authorization.k8s.io"], ["granted to", "ServiceAccount vault/vault-reviewer, by a ClusterRoleBinding"]]),
            sec("WHY", [["Vault needs to know", "whether a token is real, and still valid"], ["who can answer", "only the API server"]]),
          ],
        }),
        ev({
          id: "vl2", at: 4000, src: "vault cli", dst: VAULT, layer: "control", size: " - ", title: "AUTH METHOD AND ROLE", path: ["vault", "vault"],
          says: "On Vault, you point the Kubernetes auth method at the cluster and write a role for web.",
          info: "vault write auth/kubernetes/config kubernetes_host=… token_reviewer_jwt=…  ·  vault write auth/kubernetes/role/web …",
          decoded: [
            sec("CONFIG", [["kubernetes_host", K8S_HOST, true], ["token_reviewer_jwt", "the vault-reviewer ServiceAccount's token"], ["issuer check", "off by default: the TokenReview covers it"]]),
            sec("ROLE WEB", [["bound_service_account_names", "[web]"], ["bound_service_account_namespaces", "[default]"], ["token_policies", `[${POLICY}]`], ["token_ttl", "1h"]]),
            sec(`POLICY ${POLICY}`, [["path", `"${SECRET_PATH}"`], ["capabilities", '["read"]']]),
          ],
          note: "If Vault runs inside the cluster, leave token_reviewer_jwt out. Vault then uses its own Pod's token, and re-reads it as the kubelet rotates it. Its ServiceAccount needs the same ClusterRole either way.",
        }),
        ev({
          id: "vl3", at: 5000, src: "vault cli", dst: VAULT, layer: "control", size: "0.3 KB", title: "THE SECRET", path: ["vault", "vault"],
          says: "You write the database password into Vault. It becomes version 3.",
          info: `vault kv put secret/web/db username=web password=…  →  POST /v1/${SECRET_PATH}`,
          decoded: [sec("KV VERSION 2", [["data", "username: web · password: …"], ["result", "version 3", true], ["every write", "a new version · the old ones stay, and can be rolled back"]])],
        }),
      ],
    },
    {
      title: "THE INJECTOR",
      subtitle: "a webhook adds two containers",
      body: "The web Deployment carries three annotations: turn injection on, name the role, and name a secret to fetch. The injector is a mutating webhook, a Deployment on node-1. When the ReplicaSet controller creates a Pod, the API server sends the Pod to it before saving anything. It answers with a patch: an init container, a sidecar, three volumes that live in memory, and a mount for the app. From here the Pod has three containers, and the Deployment's manifest never said so.",
      facts: [
        ["ANNOTATIONS", "agent-inject: true · role: web · agent-inject-secret-db-config"],
        ["WEBHOOK", `${INJECTOR} · failurePolicy Ignore`],
        ["ADDS", "init container · sidecar · 3 volumes in memory"],
        ["THE APP'S SPEC", "one mount: /vault/secrets"],
      ],
      view: "cluster",
      focus: ["you", "api", "kcm", "node1", "node2"],
      events: [
        ev({
          id: "vl4", at: 60000, src: KCM, dst: API, layer: "control", size: "2.1 KB", title: "A POD FOR WEB", path: ["kcm", "api"],
          says: "The ReplicaSet controller creates a Pod for web. Its spec is still one container.",
          info: `POST /api/v1/namespaces/default/pods  ${POD}`,
          decoded: [sec("POD SPEC", [["serviceAccountName", "web", true], ["containers", "[web]"], ["volumes", "the ServiceAccount token, and nothing else"], ["annotations", "vault.hashicorp.com/agent-inject: \"true\" · …/role: \"web\" · …/agent-inject-secret-db-config: \"secret/data/web/db\""]])],
        }),
        ev({
          id: "vl5", at: 60020, src: API, dst: INJECTOR, layer: "control", size: "3.4 KB", title: "ADMISSIONREVIEW", path: ["api", "node1"],
          says: "Before the Pod is saved, the API server offers it to the injector on node-1.",
          info: "POST https://vault-agent-injector-svc.vault.svc:443/mutate",
          decoded: [sec("ADMISSIONREVIEW", [["kind", "Pod · CREATE"], ["matches", "vault.hashicorp.com/agent-inject: true"], ["if it were absent", "no patch, and the Pod starts as it was"]])],
        }),
        ev({
          id: "vl6", at: 60040, src: INJECTOR, dst: API, layer: "control", size: "6.8 KB", title: "THE PATCH", path: ["node1", "api"],
          says: "The injector answers with a patch: two containers, three volumes, and a mount in web.",
          info: "JSON patch · 7 operations",
          decoded: [
            sec("ADDED", [["/spec/volumes", "home-init · home-sidecar · vault-secrets · all emptyDir, medium Memory"], ["/spec/containers/0/volumeMounts", "vault-secrets, at /vault/secrets"], ["/spec/initContainers", `${INIT} · hashicorp/vault:2.2.2`], ["/spec/containers", `${SIDE} · the same image`]]),
            sec("ALSO", [["both agents run as", "uid 100, gid 1000 · no capabilities, a read-only root filesystem"], ["annotation", "vault.hashicorp.com/agent-inject-status: injected"], ["failurePolicy", "Ignore: with the injector down, the Pod starts without the agent"]]),
          ],
        }),
        ev({
          id: "vl7", at: 60060, src: API, dst: "kubelet · node-2", layer: "control", size: "6.4 KB", title: "THE PATCHED POD REACHES NODE-2", path: ["api", "node2"],
          says: "The saved Pod reaches node-2's kubelet, with three containers in it.",
          info: `WATCH ADDED Pod ${POD} · scheduled on node-2`,
          pods: { node2: ["other", "v1", "v1", "starting"] },
          decoded: [sec("WHAT THE KUBELET SEES", [["initContainers", `[${INIT}]`], ["containers", "[web, vault-agent]"], ["volumes", "four: the token, and three in memory"]])],
        }),
      ],
    },
    {
      title: "INSIDE THE POD",
      subtitle: "the init container runs first",
      body: "Look inside the Pod on node-2. The kubelet runs init containers in order, and does not start the regular ones until each has exited with code 0. So the first thing that runs is vault-agent-init, with one job: put the secret where the app will look for it. Its first move is to read the Pod's ServiceAccount token. Every Pod has one, mounted by the kubelet. It is a JWT that says which ServiceAccount this is, and it is the only proof of identity a Pod has.",
      facts: [
        ["ORDER", `${INIT}, then web and vault-agent`],
        ["ITS COMMAND", "vault agent -config=/home/vault/config.json"],
        ["ITS IDENTITY", "ServiceAccount default/web"],
        ["EXITS", "as soon as the file is written"],
      ],
      view: "vault",
      focus: ["v.init", "v.token", "v.web", "v.side", "v.file", "v.vault"],
      events: [
        ev({
          id: "vl8", at: 61000, src: INIT, dst: INIT, layer: "node", size: " - ", title: "INIT FIRST", path: ["v.init", "v.init"],
          says: "The kubelet starts the init container, and only the init container.",
          info: "vault agent -config=/home/vault/config.json",
          decoded: [
            sec("CONFIG, AS THE INJECTOR WROTE IT", [["auto_auth.method", "kubernetes · mount auth/kubernetes · role web"], ["templates[0]", `${SECRET_PATH} → ${FILE}`], ["exit_after_auth", "true · for this container only"]]),
            sec("WHILE IT RUNS", [["web", "not started yet"], ["vault-agent", "not started either"], ["if it fails", "the kubelet restarts it, and the app never starts"]]),
          ],
          note: "The config is not a file in the image. The injector passes it as an environment variable, VAULT_CONFIG, base64-encoded, and the container's command decodes it before starting the agent.",
        }),
        ev({
          id: "vl9", at: 61100, src: INIT, dst: "serviceaccount/token", layer: "node", size: "1.2 KB", title: "READ THE TOKEN", path: ["v.init", "v.token"],
          says: "The agent reads the token the kubelet mounted for the Pod's ServiceAccount.",
          info: `cat ${TOKEN_PATH}`,
          decoded: [sec("JWT CLAIMS", [["iss", K8S_HOST], ["sub", "system:serviceaccount:default:web", true], ["aud", K8S_HOST], ["exp", "about an hour after the kubelet mounted it"], ["kubernetes.io", "namespace default · service-account.name web"]])],
          note: "This token is a real credential for the cluster: with it, a caller can do whatever ServiceAccount web may do. Vault's docs say as much, which is one reason web has no permissions beyond the defaults. The role's audience setting narrows it further, with a dedicated projected token.",
        }),
        ev({
          id: "vl10", at: 61200, src: INIT, dst: VAULT, layer: "net", size: "1.6 KB", title: "LOGIN", path: ["v.init", "v.vault"],
          says: "The agent sends the token to Vault, with the name of the role it wants.",
          info: `POST ${VAULT_URL}/v1/auth/kubernetes/login`,
          decoded: [sec("REQUEST", [["role", "web", true], ["jwt", "eyJhbGciOiJSUzI1NiIs… · the file, unchanged"], ["tls", "Vault's certificate, checked against the CA the injector passed"]])],
        }),
      ],
    },
    {
      title: "A TOKEN REVIEW",
      subtitle: "Vault asks the cluster",
      body: "Vault has the JWT. It reads the namespace and the ServiceAccount name out of it and checks them against the role: web, in default, is allowed. That only shows what the token claims. To see whether the claim holds, Vault calls the cluster's TokenReview API, as vault-reviewer. The API server checks the signature, the expiry, and that the ServiceAccount still exists, and answers with the username. Only then does Vault make a token of its own.",
      facts: [
        ["FROM THE JWT", "system:serviceaccount:default:web"],
        ["ROLE WEB", "name web, namespace default · allowed"],
        ["ASKS", "POST /apis/authentication.k8s.io/v1/tokenreviews"],
        ["GETS", "a Vault token · 1 h · one policy"],
      ],
      view: "vault",
      focus: ["v.vault", "v.api"],
      events: [
        ev({
          id: "vl11", at: 61250, src: VAULT, dst: API, layer: "api", size: "3.1 KB", title: "TOKENREVIEW", path: ["v.vault", "v.api"],
          says: "Vault asks the API server whether the token is real, using the reviewer's token to ask.",
          info: `POST ${K8S_HOST}/apis/authentication.k8s.io/v1/tokenreviews`,
          decoded: [
            sec("REQUEST", [["Authorization", "Bearer <vault-reviewer's token>"], ["spec.token", "the JWT the agent sent"], ["as", "ServiceAccount vault/vault-reviewer"]]),
            sec("BEFORE THIS", [["name", "web: in the role's list"], ["namespace", "default: in the role's list"], ["a wrong one", "403 service account name not authorized, and no call to the cluster"]]),
          ],
        }),
        ev({
          id: "vl12", at: 61330, src: API, dst: VAULT, layer: "api", size: "0.6 KB", title: "AUTHENTICATED", path: ["v.api", "v.vault"],
          says: "The API server has checked the signature, the expiry and the ServiceAccount. The token is real.",
          info: "201 Created",
          decoded: [
            sec("RESPONSE", [["status.authenticated", "true", true], ["status.user.username", "system:serviceaccount:default:web"], ["status.user.uid", "b7c1… · compared with the uid in the JWT"]]),
            sec("HAD IT BEEN FALSE", [["ServiceAccount deleted", "lookup failed: service account unauthorized"], ["expired or forged", "lookup failed: service account jwt not valid"]]),
          ],
        }),
        ev({
          id: "vl13", at: 61400, src: VAULT, dst: INIT, layer: "net", size: "1.9 KB", title: "A VAULT TOKEN", path: ["v.vault", "v.init"],
          says: "Vault answers with a token of its own, good for an hour and for one policy.",
          info: `{"auth": {"client_token": "${TOKEN}", "policies": ["${POLICY}"], …}}`,
          decoded: [sec("RESPONSE", [["auth.client_token", TOKEN, true], ["auth.policies", `[${POLICY}]`], ["auth.metadata", "service_account_name web · service_account_namespace default · role web"], ["auth.lease_duration · renewable", "3600 · true"]])],
          note: "The Vault token is not the JWT. It knows nothing about Kubernetes, it expires in an hour, and it can do exactly one thing: read one path.",
        }),
      ],
    },
    {
      title: "THE SECRET",
      subtitle: "one read, one file",
      body: "With a token, the agent does what it came for. It keeps the token in a file of its own, /home/vault/.vault-token, on a volume the app container never sees. Then it renders its template, which means reading every secret the template names. The read goes to Vault with the token in a header. Vault checks the token's policies against the path: web-db-read allows reading secret/data/web/db and nothing else. Back comes the data, with its version number. The agent writes the rendered lines to /vault/secrets/db-config, in the memory volume, and exits. Now web starts.",
      facts: [
        ["READ", `GET /v1/${SECRET_PATH}`],
        ["POLICY CHECK", `${POLICY}: read ${SECRET_PATH} · allowed`],
        ["WRITES", `${FILE} · mode 0644`],
        ["THEN", "exit 0 · web starts"],
      ],
      view: "vault",
      focus: ["v.init", "v.vault", "v.file", "v.web"],
      events: [
        ev({
          id: "vl14", at: 61450, src: INIT, dst: INIT, layer: "node", size: "0.2 KB", title: "SINK", path: ["v.init", "v.init"],
          says: "The agent writes its Vault token to a file that only it can read.",
          info: "write /home/vault/.vault-token",
          decoded: [sec("WHERE THE TOKEN GOES", [["file", "/home/vault/.vault-token"], ["volume", "home-init · emptyDir in memory, mounted in this container only"], ["web", "cannot read it: the volume is not in web's mounts"]])],
        }),
        ev({
          id: "vl15", at: 61500, src: INIT, dst: VAULT, layer: "net", size: "0.9 KB", title: "READ THE SECRET", path: ["v.init", "v.vault"],
          says: "The agent reads the secret the template names, with the Vault token in a header.",
          info: `GET ${VAULT_URL}/v1/${SECRET_PATH}`,
          decoded: [sec("REQUEST", [["X-Vault-Token", TOKEN], ["path", SECRET_PATH], ["why /data", "the second version of the KV engine keeps data and metadata apart"]])],
        }),
        ev({
          id: "vl16", at: 61540, src: VAULT, dst: VAULT, layer: "control", size: " - ", title: "POLICY CHECK", path: ["v.vault", "v.vault"],
          says: "Vault checks what this token may do, and reading this path is on the list.",
          info: `${POLICY}: path "${SECRET_PATH}" { capabilities = ["read"] }`,
          decoded: [sec("ACL", [["token policies", `[${POLICY}]`], ["path asked", SECRET_PATH, true], ["capabilities", "read · allowed"], ["any other path", "403 · permission denied"]])],
        }),
        ev({
          id: "vl17", at: 61580, src: VAULT, dst: INIT, layer: "net", size: "0.7 KB", title: "THE DATA", path: ["v.vault", "v.init"],
          says: "Vault returns the secret, as version 3.",
          info: `{"data": {"data": {"username": "web", "password": "…"}, "metadata": {"version": 3}}}`,
          decoded: [sec("RESPONSE", [["data.data.username", "web"], ["data.data.password", PASSWORD, true], ["data.metadata.version", "3"], ["lease", "none · a static secret is not rented out"]])],
        }),
        ev({
          id: "vl18", at: 61650, src: INIT, dst: "db-config", layer: "node", size: "0.1 KB", title: "RENDER", path: ["v.init", "v.file"],
          says: "The agent runs the template and writes the result into the shared memory volume.",
          info: `template → ${FILE}`,
          decoded: [
            sec("TEMPLATE", [["text", `${TEMPLATE}…`]]),
            sec("FILE", [["username", "web"], ["password", PASSWORD, true], ["mode", "0644, the default when the file did not exist"], ["volume", "vault-secrets · emptyDir in memory"]]),
          ],
        }),
        ev({
          id: "vl19", at: 62000, src: APP, dst: "db-config", layer: "node", size: " - ", title: "WEB STARTS", path: ["v.web", "v.file"],
          says: "The init container has exited, so web starts, and reads its config like any file.",
          info: `readFileSync("${FILE}")`,
          pods: { node2: ["other", "v1", "v1", "v2"] },
          decoded: [sec("WHAT THE APP KNOWS", [["its config", "a file with two lines"], ["Vault", "nothing: no address, no token, no library"], ["the password in etcd", "not there"]])],
          note: "Environment variables would not do here. A process reads them once, when it starts. A file can change under a running app, which is what the sidecar is for.",
        }),
      ],
    },
    {
      title: "THE SIDECAR",
      subtitle: "kept fresh, for the life of the Pod",
      body: "The sidecar ran the same login while the app was starting, into a token file of its own. Unlike the init container it does not exit: exit_after_auth is false for it. Two things need keeping up. The Vault token expires after an hour, so the agent renews it before then, and logs in again when it can be renewed no more. And secrets change. Vault does not push, so the agent asks again on a timer: every five minutes for a static secret like this one. When the password is rotated in Vault, the file follows within five minutes. Whether the app notices is up to the app.",
      facts: [
        ["TOKEN", "renewed before the hour · PUT /v1/auth/token/renew-self"],
        ["SECRET", "fetched again every 5 min"],
        ["A ROTATION", "version 4 in Vault → the file changes"],
        ["THE APP", "must read the file again to see it"],
      ],
      view: "vault",
      focus: ["v.side", "v.vault", "v.file", "v.web"],
      events: [
        ev({
          id: "vl20", at: 600000, src: "vault cli", dst: VAULT, layer: "control", size: "0.3 KB", title: "ROTATED", path: ["v.vault", "v.vault"],
          says: "Someone changes the database password in Vault. It becomes version 4.",
          info: "vault kv put secret/web/db username=web password=…  →  version 4",
          decoded: [sec("IN VAULT", [["version", "3 → 4", true], ["the running Pod", "told nothing"]])],
        }),
        ev({
          id: "vl21", at: 660000, src: SIDE, dst: VAULT, layer: "net", size: "0.9 KB", title: "FIVE MINUTES LATER", path: ["v.side", "v.vault"],
          says: "On its timer, the sidecar asks for the secret again.",
          info: `GET ${VAULT_URL}/v1/${SECRET_PATH}`,
          decoded: [
            sec("TIMER", [["static_secret_render_interval", "5m · the agent's default"], ["what it looks for", "a version other than the 3 it rendered"]]),
            sec("ITS TOKEN", [["kept alive", "renewed with PUT /v1/auth/token/renew-self"], ["when it can be renewed no more", "log in again"]]),
          ],
        }),
        ev({
          id: "vl22", at: 660040, src: VAULT, dst: SIDE, layer: "net", title: "VERSION 4", size: "0.7 KB", path: ["v.vault", "v.side"],
          says: "Vault returns version 4.",
          info: `{"data": {"data": {"username": "web", "password": "…"}, "metadata": {"version": 4}}}`,
          decoded: [sec("RESPONSE", [["data.data.password", "pg-4d81e6b0a97f", true], ["data.metadata.version", "4"]])],
        }),
        ev({
          id: "vl23", at: 660100, src: SIDE, dst: "db-config", layer: "node", size: "0.1 KB", title: "RE-RENDER", path: ["v.side", "v.file"],
          says: "The sidecar renders the template again, and the file under the app changes.",
          info: `template → ${FILE}`,
          decoded: [
            sec("FILE", [["password", `${PASSWORD} → pg-4d81e6b0a97f`, true], ["web", "told nothing · an app that read the file at start keeps the old password"]]),
            sec("IF VAULT IS DOWN", [["the sidecar", "retries, with waits that grow from 1 s to 5 min"], ["the file", "stays as it was · the app keeps running"]]),
          ],
        }),
      ],
    },
    {
      title: "THE OTHER ROAD",
      subtitle: "the Vault Secrets Operator",
      body: "The injector is not the only way, and for some teams not the best one. Each Pod with an agent is one more container to schedule and feed, and every such Pod must reach Vault before its app can start. The Vault Secrets Operator takes another road. It is one Deployment for the whole cluster. You give it two custom resources: a VaultAuth, naming the ServiceAccount web and the role, and a VaultStaticSecret, naming the path in Vault and a Kubernetes Secret to write. The operator does the login and the read itself, with a token it asks the API server to mint for ServiceAccount web, and puts the result in an ordinary Secret. The Pod then mounts that Secret, as in ConfigMaps and Secrets. No sidecar, and Vault being down does not stop a Pod from starting. The price is the one from the start of this lesson: the secret is in etcd again, unless encryption at rest is on.",
      facts: [
        ["CUSTOM RESOURCES", "VaultAuth · VaultStaticSecret · secrets.hashicorp.com/v1beta1"],
        ["THE OPERATOR", "one Deployment · logs in as ServiceAccount web"],
        ["WRITES", "Secret web-db · an ordinary Kubernetes Secret"],
        ["TRADE", "no sidecar, Pods start without Vault · the data is in etcd"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "node2", "vault"],
      events: [
        ev({
          id: "vl24", at: 1200000, src: "kubectl", dst: API, layer: "api", size: "1.4 KB", title: "TWO CUSTOM RESOURCES", path: ["you", "api"],
          says: "You apply a VaultAuth and a VaultStaticSecret. The operator watches for both.",
          info: "kubectl apply -f vault-auth.yaml -f vault-static-secret.yaml",
          decoded: [
            sec("VAULTAUTH WEB", [["mount", "kubernetes"], ["kubernetes.serviceAccount", "web"], ["kubernetes.audiences", "[vault]"], ["kubernetes.roles", "[web]"]]),
            sec("VAULTSTATICSECRET WEB-DB", [["vaultAuthRef", "web"], ["mount · path · type", `secret · web/db · kv-v2`], ["destination", "name web-db · create true"], ["refreshAfter", "1h"]]),
          ],
        }),
        ev({
          id: "vl25", at: 1200050, src: VSO, dst: VAULT, layer: "net", size: "1.6 KB", title: "THE OPERATOR LOGS IN AS WEB", path: ["node1", "vault"],
          says: "The operator asks for a token for ServiceAccount web, logs in with it, and reads the secret.",
          info: `TokenRequest → POST ${VAULT_URL}/v1/auth/kubernetes/login → GET /v1/${SECRET_PATH}`,
          decoded: [sec("A TOKEN FOR SOMEONE ELSE", [["POST …/serviceaccounts/web/token", "audiences [vault] · good for 600 s"], ["then", "login with role web, exactly as the agent did"], ["the operator's own ServiceAccount", "may mint tokens for web, and create Secrets"]])],
        }),
        ev({
          id: "vl26", at: 1200200, src: VSO, dst: API, layer: "api", size: "0.6 KB", title: "AN ORDINARY SECRET", path: ["node1", "api"],
          says: "It writes what it read into a Kubernetes Secret, where any Pod can mount it.",
          info: "POST /api/v1/namespaces/default/secrets  web-db",
          res: { "app-secret": secret("Vault · version 4") },
          decoded: [
            sec("SECRET WEB-DB", [["data", "username: d2Vi · password: cGct… · base64"], ["read by", "anyone allowed to read Secrets in default"]]),
            sec("KEPT UP TO DATE", [["refreshAfter", "1h · read again"], ["rolloutRestartTargets", "Deployment web · restarted when the secret changes"]]),
          ],
          note: "A third road is the Secrets Store CSI driver: a volume that appears in the Pod straight from Vault and never touches etcd. It needs a privileged Pod on every node, and the Pod cannot start while Vault is down.",
        }),
      ],
    },
  ],
  timing: [
    { value: "t1", label: "Pod created and patched", layer: "control", start: 60000, duration: 60 },
    { value: "t2", label: "init container: login, read, render", layer: "node", start: 61000, duration: 1000 },
    { value: "t3", label: "rotation reaches the file", layer: "net", start: 600000, duration: 60100 },
  ],
  timingNote: "Times from one illustrative run. Two of them are defaults: the agent asks about a static secret every 5 minutes, and a token from this role lasts 1 hour.",
  summary: {
    title: "A TOKEN FOR A FILE",
    body: "The Pod proves who it is with the one thing it already has, its ServiceAccount token, and Vault checks that with the cluster instead of taking its word. What comes back is a Vault token, short-lived and good for one path, and it never reaches the app. The app gets a file. The injector arranges this with an init container that runs before the app and a sidecar that keeps the file current. It keeps secrets out of etcd, at the price of a container in every Pod that needs one.",
    facts: [
      ["PROOF OF IDENTITY", "the Pod's ServiceAccount token · checked by TokenReview"],
      ["VAULT TOKEN", "1 h · one policy · kept from the app"],
      ["THE APP SEES", `${FILE} · a file in memory`],
      ["NEXT", "A certificate from Let's Encrypt"],
    ],
  },
}
