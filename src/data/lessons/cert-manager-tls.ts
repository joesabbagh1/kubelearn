import type { Lesson, PodLayout, Resource } from "../types"
import { ev, layer, sec } from "./helpers"

const API = "kube-apiserver"
const CM = "cert-manager"
const LE = "Let's Encrypt"
const NGINX = "ingress-nginx"
const SOLVER = "acme solver"
const VISITOR = "198.51.100.7"
const ACME = "https://acme-v02.api.letsencrypt.org"
const ACCOUNT = `${ACME}/acme/acct/2318475093`
const TOKEN = "LoqXcYV8q5ONbJQxbmR7SCTNo3tiAXDfowyjxAjEuX0"
const THUMB = "9jg46WB3rR_AHD-EBXdN7cBkH1WOu0tA3M9fm21mqTI"
const CHALLENGE_PATH = `/.well-known/acme-challenge/${TOKEN}`
const ORDER = "tls-shop-1-3412853027"
const CHALLENGE = `${ORDER}-1898346719`
const NEXT_KEY = "tls-shop-7xk2p"
const SOLVER_POD = "cm-acme-http-solver-x7k9d"

const issuer = (sub: string, state?: Resource["state"]): Resource => ({ kind: "issuer", name: "ClusterIssuer letsencrypt-prod", sub, state })
const ing = (sub: string, state?: Resource["state"]): Resource => ({ kind: "ingress", name: "Ingress shop", sub, state })
const cert = (sub: string, state?: Resource["state"]): Resource => ({ kind: "certificate", name: "Certificate tls-shop", sub, state })
const cr = (n: number, sub: string, state?: Resource["state"]): Resource => ({ kind: "certificaterequest", name: `CertificateRequest tls-shop-${n}`, sub, state })
const order = (sub: string, state?: Resource["state"]): Resource => ({ kind: "order", name: "Order tls-shop-1-34128…", sub, state })
const challenge = (sub: string, state?: Resource["state"]): Resource => ({ kind: "challenge", name: "Challenge …-18983", sub, state })
const secret = (sub: string, state?: Resource["state"]): Resource => ({ kind: "secret", name: "Secret tls-shop", sub, state })

/** node-1 runs ingress-nginx and cert-manager (the two grey Pods) and one web Pod; node-2 the other two */
const PODS: PodLayout = { node1: ["other", "other", "v1"], node2: ["other", "v1", "v1"] }

const DAY = 86_400_000
const RENEW = 60 * DAY

export const certManagerTls: Lesson = {
  id: "cert-manager-tls",
  title: "A certificate from Let's Encrypt",
  subtitle: "cert-manager, ACME and HTTP-01",
  category: "security",
  seo: {
    title: "How cert-manager issues a Let's Encrypt cert",
    description: "How cert-manager gets a TLS certificate for an Ingress: a Certificate, an ACME order, an HTTP-01 challenge answered by a solver Pod, and a Secret nginx serves.",
  },
  actors: ["you", "cp", "node1", "node2", "lb", "visitor", "letsencrypt", "cm-issuer", "shop-ing", "cm-cert", "cm-cr", "cm-order", "cm-challenge", "cm-secret"],
  opens: { node1: "certmanager" },
  pods: PODS,
  lanes: {
    kubectl: "you",
    [API]: "control plane",
    [CM]: "cert-manager",
    [LE]: "Let's Encrypt",
    "load balancer": "ingress-nginx", [NGINX]: "ingress-nginx",
    [SOLVER]: "solver Pod", "kubelet · node-1": "solver Pod",
    visitor: "visitor",
  },
  overview: {
    body: "In Ingress and Gateway API, ingress-nginx served shop.example.com with a certificate from Let's Encrypt, kept in a Secret called tls-shop. Nobody pasted that certificate in. cert-manager asked for it, and to get it had to prove to Let's Encrypt that it controls shop.example.com. Follow the whole exchange: an annotation on the Ingress becomes a Certificate, the Certificate becomes an ACME order, the order asks for a file at a URL, a small Pod serves the file, Let's Encrypt fetches it from the internet, and a signed chain lands in the Secret. Then watch it happen again, on its own, 60 days later.",
    facts: [
      ["CERT-MANAGER", "v1.20 · namespace cert-manager · on node-1"],
      ["ISSUER", "Let's Encrypt · production directory · ACME"],
      ["PROOF", "HTTP-01 · a file under /.well-known/acme-challenge/"],
      ["RESULT", "Secret tls-shop · 90 days · renewed at day 60"],
    ],
  },
  steps: [
    {
      title: "AN ACCOUNT WITH LET'S ENCRYPT",
      subtitle: "the ClusterIssuer",
      body: "First you tell cert-manager where certificates come from. A ClusterIssuer is a custom resource that cert-manager installs. This one names Let's Encrypt's production directory, the Secret to keep an account key in, and one way of proving a name: HTTP-01, served through the ingress class nginx. cert-manager sees the new issuer, makes a private key, and registers it with Let's Encrypt as an ACME account. From then on every request it makes to Let's Encrypt is signed with that key. Let's Encrypt knows the cluster only as that key.",
      facts: [
        ["KIND", "ClusterIssuer · cert-manager.io/v1 · any namespace may use it"],
        ["SERVER", `${ACME}/directory`],
        ["ACCOUNT KEY", "Secret letsencrypt-prod-account-key · ns cert-manager"],
        ["SOLVER", "http01 · ingressClassName nginx"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "letsencrypt", "cm-issuer"],
      events: [
        ev({
          id: "cm1", at: 0, src: "kubectl", dst: API, layer: "api", size: "0.6 KB", title: "APPLY THE CLUSTERISSUER", path: ["you", "api"],
          says: "You apply a ClusterIssuer that points at Let's Encrypt.",
          info: "kubectl apply -f cluster-issuer.yaml  →  POST /apis/cert-manager.io/v1/clusterissuers",
          res: { "cm-issuer": issuer("not ready yet", "creating") },
          decoded: [
            sec("CLUSTERISSUER LETSENCRYPT-PROD", [["spec.acme.server", `${ACME}/directory`, true], ["spec.acme.privateKeySecretRef", "letsencrypt-prod-account-key"], ["spec.acme.solvers[0]", "http01.ingress.ingressClassName: nginx"], ["spec.acme.email", "left out"]]),
            sec("WHY A CLUSTERISSUER", [["an Issuer", "serves Certificates in its own namespace only"], ["a ClusterIssuer", "serves every namespace · its Secrets live in cert-manager's"]]),
          ],
          note: "The email field is optional. Let's Encrypt stopped sending expiry warnings by email in 2025, so it is mostly a way for them to reach you about the account.",
        }),
        ev({
          id: "cm2", at: 400, src: CM, dst: API, layer: "api", size: "1.9 KB", title: "AN ACCOUNT KEY", path: ["node1", "api"],
          says: "cert-manager sees the issuer, makes a private key and saves it in a Secret.",
          info: "POST /api/v1/namespaces/cert-manager/secrets  letsencrypt-prod-account-key",
          decoded: [sec("SECRET LETSENCRYPT-PROD-ACCOUNT-KEY", [["type", "Opaque"], ["data.tls.key", "an RSA 2048 private key · PEM", true], ["lose it", "and cert-manager registers a new account; the certificates already issued keep working"]])],
        }),
        ev({
          id: "cm3", at: 600, src: CM, dst: LE, layer: "net", size: "1.4 KB", title: "NEWACCOUNT", path: ["node1", "letsencrypt"],
          says: "cert-manager registers the key with Let's Encrypt, in a request signed with that key.",
          info: `POST ${ACME}/acme/new-acct`,
          decoded: [
            sec("BEFORE IT", [["GET /directory", "the URLs of new-nonce, new-acct, new-order"], ["HEAD /acme/new-nonce", "a Replay-Nonce · every signed request uses up one"]]),
            sec("JWS", [["protected.alg", "RS256"], ["protected.jwk", "the account's public key"], ["protected.nonce", "the one just fetched"], ["payload", '{"termsOfServiceAgreed": true}']]),
          ],
        }),
        ev({
          id: "cm4", at: 900, src: LE, dst: CM, layer: "net", size: "0.8 KB", title: "ACCOUNT CREATED", path: ["letsencrypt", "node1"],
          says: "Let's Encrypt answers with the account's URL. That URL is how every later request names the account.",
          info: `201 Created  Location: ${ACCOUNT}`,
          decoded: [sec("RESPONSE", [["status", "valid"], ["Location", ACCOUNT, true], ["from now on", "requests carry kid: <this URL> instead of the whole public key"]])],
        }),
        ev({
          id: "cm5", at: 1000, src: CM, dst: API, layer: "api", size: "0.4 KB", title: "ISSUER READY", path: ["node1", "api"],
          says: "cert-manager marks the issuer Ready.",
          info: "PATCH /apis/cert-manager.io/v1/clusterissuers/letsencrypt-prod/status",
          res: { "cm-issuer": issuer("Ready") },
          decoded: [sec("STATUS", [["conditions[Ready]", "True · ACMEAccountRegistered", true], ["acme.uri", ACCOUNT]])],
        }),
      ],
    },
    {
      title: "A CERTIFICATE FROM AN ANNOTATION",
      subtitle: "ingress-shim writes the Certificate",
      body: "The shop's Ingress already lists shop.example.com under tls, with secretName tls-shop. Add one annotation, cert-manager.io/cluster-issuer: letsencrypt-prod, and a part of cert-manager called ingress-shim notices. It writes a Certificate for you: the names from tls.hosts, the Secret from secretName, the issuer from the annotation, owned by the Ingress. The Certificate's controller looks for Secret tls-shop, finds nothing, and starts issuing. It makes a new private key first and parks it in a temporary Secret, then puts the key's public half in a certificate signing request, a CertificateRequest.",
      facts: [
        ["ANNOTATION", "cert-manager.io/cluster-issuer: letsencrypt-prod"],
        ["CERTIFICATE", "tls-shop · dnsNames [shop.example.com] · owned by Ingress shop"],
        ["PRIVATE KEY", `RSA 2048 · in Secret ${NEXT_KEY} for now`],
        ["REQUEST", "CertificateRequest tls-shop-1 · revision 1"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "shop-ing", "cm-cert", "cm-cr"],
      events: [
        ev({
          id: "cm6", at: 60000, src: "kubectl", dst: API, layer: "api", size: "1.1 KB", title: "ANNOTATE THE INGRESS", path: ["you", "api"],
          says: "You add the issuer annotation to the shop's Ingress.",
          info: "kubectl annotate ingress shop cert-manager.io/cluster-issuer=letsencrypt-prod",
          res: { "shop-ing": ing("shop.example.com") },
          decoded: [
            sec("INGRESS SHOP", [["annotations", "cert-manager.io/cluster-issuer: letsencrypt-prod", true], ["spec.ingressClassName", "nginx"], ["spec.tls[0].hosts", "[shop.example.com]"], ["spec.tls[0].secretName", "tls-shop · does not exist yet"]]),
            sec("MEANWHILE", [["ingress-nginx", "serves its own self-signed certificate for this host"], ["a browser", "Kubernetes Ingress Controller Fake Certificate · a warning page"]]),
          ],
        }),
        ev({
          id: "cm7", at: 60050, src: CM, dst: API, layer: "api", size: "1.3 KB", title: "INGRESS-SHIM CREATES A CERTIFICATE", path: ["node1", "api"],
          says: "cert-manager's ingress-shim writes a Certificate from what the Ingress says.",
          info: "POST /apis/cert-manager.io/v1/namespaces/default/certificates  tls-shop",
          res: { "cm-cert": cert("Issuing", "creating") },
          decoded: [
            sec("CERTIFICATE TLS-SHOP", [["spec.dnsNames", "[shop.example.com]", true], ["spec.secretName", "tls-shop"], ["spec.issuerRef", "ClusterIssuer letsencrypt-prod"], ["ownerReferences", "Ingress shop · delete the Ingress and this goes too"]]),
            sec("DEFAULTS", [["duration", "the issuer decides · Let's Encrypt gives 90 days"], ["renewBefore", "a third of the duration · day 60"], ["privateKey", "RSA 2048 · rotationPolicy Always"]]),
          ],
          note: "Each extra name in tls.hosts becomes another dnsName on this Certificate, and later another authorization and another Challenge. One name keeps this lesson short.",
        }),
        ev({
          id: "cm8", at: 60080, src: CM, dst: API, layer: "api", size: "0.4 KB", title: "NO SECRET, SO ISSUE", path: ["node1", "api"],
          says: "The Certificate's controller finds no Secret tls-shop, so it sets Issuing.",
          info: "PATCH /apis/cert-manager.io/v1/namespaces/default/certificates/tls-shop/status",
          decoded: [sec("STATUS", [["conditions[Ready]", "False · DoesNotExist"], ["conditions[Issuing]", "True · Issuing certificate as Secret does not exist", true]])],
        }),
        ev({
          id: "cm9", at: 60120, src: CM, dst: API, layer: "api", size: "1.9 KB", title: "THE NEXT PRIVATE KEY", path: ["node1", "api"],
          says: "It makes a private key and keeps it in a temporary Secret until there is a certificate to pair it with.",
          info: `POST /api/v1/namespaces/default/secrets  ${NEXT_KEY}`,
          decoded: [sec(`SECRET ${NEXT_KEY.toUpperCase()}`, [["labels", "cert-manager.io/next-private-key: \"true\""], ["data.tls.key", "RSA 2048 · new, never used", true], ["why apart", "tls-shop must not hold a key that has no certificate yet"]])],
        }),
        ev({
          id: "cm10", at: 60160, src: CM, dst: API, layer: "api", size: "2.2 KB", title: "CERTIFICATEREQUEST", path: ["node1", "api"],
          says: "It writes a certificate signing request for shop.example.com, signed with the new key.",
          info: "POST /apis/cert-manager.io/v1/namespaces/default/certificaterequests  tls-shop-1",
          res: { "cm-cr": cr(1, "Approved", "creating") },
          decoded: [
            sec("CERTIFICATEREQUEST TLS-SHOP-1", [["spec.request", "-----BEGIN CERTIFICATE REQUEST----- … base64", true], ["CSR subject", "no CN · SAN DNS:shop.example.com"], ["annotations", `certificate-revision: "1" · private-key-secret-name: ${NEXT_KEY}`], ["spec.issuerRef", "ClusterIssuer letsencrypt-prod"]]),
            sec("APPROVAL", [["conditions[Approved]", "True · by cert-manager's own approver"], ["could be", "a policy approver instead, to limit who may ask for which names"]]),
          ],
          note: "The private key never leaves the cluster. Let's Encrypt gets the CSR, which carries the public key and the names, and a signature that proves whoever sent it holds the private key.",
        }),
      ],
    },
    {
      title: "AN ACME ORDER",
      subtitle: "Let's Encrypt asks for proof",
      body: "The CertificateRequest names an ACME issuer, so cert-manager's ACME side takes it. It writes an Order, a custom resource that mirrors one order at Let's Encrypt, and sends new-order with the one name. Let's Encrypt answers with an authorization to complete before it will sign, and a finalize URL to send the CSR to once it has. The authorization offers three ways to prove control of shop.example.com: put a file on its web server (HTTP-01), put a TXT record in its DNS (DNS-01), or answer a special TLS handshake (TLS-ALPN-01). The issuer said HTTP-01, so cert-manager writes one Challenge for it.",
      facts: [
        ["ORDER", `${ORDER} · pending`],
        ["AUTHORIZATION", "shop.example.com · pending · 3 challenge types"],
        ["PICKED", "HTTP-01, as the issuer's solver says"],
        ["CHALLENGE", "one token · one Challenge resource"],
      ],
      view: "cluster",
      focus: ["api", "node1", "letsencrypt", "cm-cr", "cm-order", "cm-challenge"],
      events: [
        ev({
          id: "cm11", at: 60200, src: CM, dst: API, layer: "api", size: "2.4 KB", title: "AN ORDER", path: ["node1", "api"],
          says: "cert-manager writes an Order for the CertificateRequest.",
          info: `POST /apis/acme.cert-manager.io/v1/namespaces/default/orders  ${ORDER}`,
          res: { "cm-cr": cr(1, "waiting on the order"), "cm-order": order("pending", "creating") },
          decoded: [sec(`ORDER ${ORDER.toUpperCase()}`, [["spec.dnsNames", "[shop.example.com]"], ["spec.request", "the CSR, copied from the CertificateRequest"], ["ownerReferences", "CertificateRequest tls-shop-1"], ["name", "the request's name and a hash of its spec", true]])],
        }),
        ev({
          id: "cm12", at: 60300, src: CM, dst: LE, layer: "net", size: "1.1 KB", title: "NEW-ORDER", path: ["node1", "letsencrypt"],
          says: "cert-manager asks Let's Encrypt for a certificate for shop.example.com.",
          info: `POST ${ACME}/acme/new-order`,
          decoded: [sec("JWS", [["protected.kid", ACCOUNT], ["protected.url", `${ACME}/acme/new-order`], ["payload", '{"identifiers": [{"type": "dns", "value": "shop.example.com"}]}', true]])],
        }),
        ev({
          id: "cm13", at: 60500, src: LE, dst: CM, layer: "net", size: "0.7 KB", title: "ORDER PENDING", path: ["letsencrypt", "node1"],
          says: "Let's Encrypt opens the order and lists one authorization to complete first.",
          info: "201 Created  status: pending",
          decoded: [sec("ORDER", [["status", "pending"], ["expires", "in 7 days"], ["authorizations", `[${ACME}/acme/authz/2318475093/498120746263]`, true], ["finalize", `${ACME}/acme/finalize/2318475093/387611542021`]])],
        }),
        ev({
          id: "cm14", at: 60700, src: LE, dst: CM, layer: "net", size: "1.0 KB", title: "THE AUTHORIZATION", path: ["letsencrypt", "node1"],
          says: "cert-manager fetches the authorization. It offers three kinds of challenge, each with a token.",
          info: "POST-as-GET /acme/authz/2318475093/498120746263  →  200",
          decoded: [sec("AUTHORIZATION", [["identifier", "dns · shop.example.com"], ["status", "pending"], ["challenges[0]", `http-01 · token ${TOKEN}`, true], ["challenges[1]", "dns-01 · the same token"], ["challenges[2]", "tls-alpn-01 · the same token"]])],
          note: "Let's Encrypt remembers a completed authorization for a while, so an order for the same name soon after can skip straight to finalize. This one is the first, so it is pending.",
        }),
        ev({
          id: "cm15", at: 60800, src: CM, dst: API, layer: "api", size: "1.6 KB", title: "A CHALLENGE", path: ["node1", "api"],
          says: "cert-manager writes a Challenge for the HTTP-01 option, with the answer it will need to serve.",
          info: `POST /apis/acme.cert-manager.io/v1/namespaces/default/challenges  ${CHALLENGE}`,
          res: { "cm-order": order("pending"), "cm-challenge": challenge("pending", "creating") },
          decoded: [
            sec("CHALLENGE", [["spec.type", "HTTP-01"], ["spec.dnsName", "shop.example.com"], ["spec.token", TOKEN], ["spec.key", `${TOKEN}.${THUMB}`, true]]),
            sec("THE KEY AUTHORIZATION", [["is", "the token, a dot, and a hash of the account's public key"], ["so", "only the holder of this account key could have built it"]]),
          ],
        }),
      ],
    },
    {
      title: "THE SOLVER",
      subtitle: "a Pod that answers one URL",
      body: "Zoom into node-1, where cert-manager and ingress-nginx both run. To answer HTTP-01, http://shop.example.com/.well-known/acme-challenge/<token> must return the key authorization. cert-manager creates three objects for that: a solver Pod that serves exactly that string on port 8089, a Service in front of it, and an Ingress with one path, the challenge path, sent to that Service. ingress-nginx picks the Ingress up like any other and adds the path to its rules. Before bothering Let's Encrypt, cert-manager checks its own work: it fetches the URL itself, out through the internet and back in through the load balancer, the same way Let's Encrypt will.",
      facts: [
        ["POD", `${SOLVER_POD} · cert-manager-acmesolver · :8089`],
        ["INGRESS", "one path, ImplementationSpecific · ingressClassName nginx"],
        ["SELF-CHECK", `GET http://shop.example.com${CHALLENGE_PATH.slice(0, 32)}…`],
        ["EXPECTS", "200 and the key authorization, byte for byte"],
      ],
      view: "certmanager",
      focus: ["cm.ctrl", "cm.api", "cm.nginx", "cm.solver", "cm.lb"],
      events: [
        ev({
          id: "cm16", at: 61000, src: CM, dst: API, layer: "api", size: "4.8 KB", title: "THREE OBJECTS FOR ONE URL", path: ["cm.ctrl", "cm.api"],
          says: "cert-manager creates a solver Pod, a Service for it, and an Ingress for the challenge path.",
          info: "POST pods · POST services · POST ingresses  (generateName cm-acme-http-solver-)",
          pods: { node1: ["other", "other", "v1", "starting"] },
          res: { "cm-challenge": challenge("presented") },
          decoded: [
            sec("POD", [["image", "quay.io/jetstack/cert-manager-acmesolver:v1.20"], ["args", `--listen-port=8089 --domain=shop.example.com --token=${TOKEN.slice(0, 10)}… --key=…`, true], ["resources", "10m CPU, 64Mi"]]),
            sec("THE WAY IN", [["Service", "cm-acme-http-solver-9fz2q · NodePort · port 8089"], ["Ingress path", CHALLENGE_PATH, true], ["annotation", "nginx.ingress.kubernetes.io/whitelist-source-range: 0.0.0.0/0,::/0"]]),
          ],
          note: "Why a separate Ingress and not a path added to shop's? Editing someone else's Ingress could break it. With the annotation acme.cert-manager.io/http01-edit-in-place, cert-manager adds the path to the existing Ingress instead, for controllers that give each Ingress its own IP.",
        }),
        ev({
          id: "cm17", at: 61050, src: API, dst: NGINX, layer: "control", size: "1.8 KB", title: "A NEW PATH FOR NGINX", path: ["cm.api", "cm.nginx"],
          says: "ingress-nginx's watch delivers the new Ingress, and it adds the challenge path for shop.example.com.",
          info: `WATCH ADDED Ingress cm-acme-http-solver-r5lwm`,
          decoded: [sec("NGINX RULES FOR SHOP.EXAMPLE.COM", [[CHALLENGE_PATH, "→ Service cm-acme-http-solver-9fz2q", true], ["/", "→ Service web, as before"], ["on port 80", "this path is served over plain HTTP, not redirected to HTTPS"]])],
        }),
        ev({
          id: "cm18", at: 63000, src: "kubelet · node-1", dst: SOLVER, layer: "node", size: " - ", title: "THE SOLVER IS UP", path: ["cm.solver", "cm.solver"],
          says: "The solver Pod starts on node-1 and listens on port 8089.",
          info: "acmesolver: listening on :8089",
          pods: { node1: ["other", "other", "v1", "other"] },
          decoded: [sec("WHAT IT SERVES", [[`GET ${CHALLENGE_PATH.slice(0, 40)}…`, "200 · the key authorization"], ["anything else", "404"], ["Host other than shop.example.com", "404"]])],
        }),
        ev({
          id: "cm19", at: 63500, src: CM, dst: "load balancer", layer: "net", size: "0.3 KB", title: "SELF-CHECK", path: ["cm.ctrl", "cm.solver"],
          says: "cert-manager fetches the challenge URL itself, through the public address, the way Let's Encrypt will.",
          info: `GET http://shop.example.com${CHALLENGE_PATH}`,
          frame: [layer("Ethernet", "MACs", 14), layer("IPv4", "10.0.1.11 → 203.0.113.50", 20), layer("TCP", "41822 → 80", 20), layer("HTTP", "GET /.well-known/acme-challenge/…", 210)],
          decoded: [sec("SELF-CHECK", [["resolves", "shop.example.com → 203.0.113.50"], ["through", "load balancer → ingress-nginx → solver Pod"], ["compares", "the body with spec.key"]])],
          note: "When this check fails, the Challenge says so: Waiting for HTTP-01 challenge propagation: wrong status code '404', expected '200'. cert-manager retries on its own, and never tells Let's Encrypt to look until it passes. kubectl describe challenge is where to start when a certificate is stuck.",
        }),
        ev({
          id: "cm20", at: 63520, src: SOLVER, dst: CM, layer: "net", size: "0.2 KB", title: "200 · THE KEY", path: ["cm.solver", "cm.ctrl"],
          says: "The solver answers with the key authorization. The check passes.",
          info: "HTTP/1.1 200 OK  text/plain",
          decoded: [sec("RESPONSE", [["status", "200"], ["body", `${TOKEN}.${THUMB}`, true], ["matches spec.key", "yes · the Challenge may now be accepted"]])],
        }),
      ],
    },
    {
      title: "LET'S ENCRYPT LOOKS",
      subtitle: "a fetch from the outside",
      body: "Now cert-manager tells Let's Encrypt the challenge is ready. Let's Encrypt looks up shop.example.com itself, connects to port 80 at the address it finds, and asks for the token's path. The request crosses the same load balancer and the same ingress-nginx rule, and reaches the solver. It does this from more than one place: further requests come from networks in other parts of the world, so an attacker who controls one route to the shop cannot fake the answer. When enough of them agree, the challenge and the authorization are valid. cert-manager sees that on its next poll and tears the solver down.",
      facts: [
        ["ACCEPT", "POST the challenge URL with {}"],
        ["FETCHED BY", "Let's Encrypt, from several networks"],
        ["PORT", "80, plain HTTP · redirects followed to 80 or 443 only"],
        ["THEN", "challenge valid · solver Pod, Service and Ingress deleted"],
      ],
      view: "certmanager",
      focus: ["cm.ctrl", "cm.le", "cm.lb", "cm.nginx", "cm.solver"],
      events: [
        ev({
          id: "cm21", at: 63600, src: CM, dst: LE, layer: "net", size: "0.9 KB", title: "READY, LOOK NOW", path: ["cm.ctrl", "cm.le"],
          says: "cert-manager tells Let's Encrypt the challenge is ready to be checked.",
          info: `POST ${ACME}/acme/chall/2318475093/498120746263/Xc9ZqA`,
          decoded: [
            sec("JWS", [["protected.kid", ACCOUNT], ["payload", "{}", true]]),
            sec("RESPONSE", [["status", "processing"], ["type", "http-01"]]),
          ],
        }),
        ev({
          id: "cm22", at: 63900, src: LE, dst: SOLVER, layer: "net", size: "0.3 KB", title: "THE VALIDATION REQUEST", path: ["cm.le", "cm.solver"],
          says: "Let's Encrypt fetches the token's path from shop.example.com, through the load balancer and ingress-nginx.",
          info: `GET http://shop.example.com${CHALLENGE_PATH}`,
          frame: [layer("Ethernet", "MACs", 14), layer("IPv4", "Let's Encrypt → 203.0.113.50", 20), layer("TCP", "50214 → 80", 20), layer("HTTP", "GET /.well-known/acme-challenge/…", 260)],
          decoded: [
            sec("REQUEST", [["Host", "shop.example.com"], ["User-Agent", "Mozilla/5.0 (compatible; Let's Encrypt validation server; +https://www.letsencrypt.org)"], ["path", CHALLENGE_PATH, true]]),
            sec("ON THE WAY IN", [["load balancer", "203.0.113.50:80 → node-1, NodePort"], ["ingress-nginx", "host shop.example.com, the challenge path → the solver's Service"]]),
          ],
        }),
        ev({
          id: "cm23", at: 63920, src: SOLVER, dst: LE, layer: "net", size: "0.2 KB", title: "THE ANSWER", path: ["cm.solver", "cm.le"],
          says: "The solver sends the key authorization back. Let's Encrypt checks it against the account's key.",
          info: "HTTP/1.1 200 OK",
          decoded: [sec("LET'S ENCRYPT CHECKS", [["token", "the one it handed out"], ["thumbprint", "of the account key that placed the order", true], ["result", "a match"]])],
        }),
        ev({
          id: "cm24", at: 64100, src: LE, dst: SOLVER, layer: "net", size: "0.3 KB", title: "FROM OTHER NETWORKS", path: ["cm.le", "cm.solver"],
          says: "The same request arrives from other Let's Encrypt locations, and they see the same answer.",
          info: `GET http://shop.example.com${CHALLENGE_PATH}  ×  remote perspectives`,
          decoded: [sec("MULTI-PERSPECTIVE VALIDATION", [["why", "one hijacked route to 203.0.113.50 must not be enough to get a certificate"], ["rule", "the remote checks must agree with the first, all but one of them", true], ["also checked", "CAA records for example.com, from the same places"]])],
        }),
        ev({
          id: "cm25", at: 64500, src: LE, dst: CM, layer: "net", size: "0.6 KB", title: "VALID", path: ["cm.le", "cm.ctrl"],
          says: "cert-manager polls the challenge and finds it valid, and with it the authorization.",
          info: "POST-as-GET /acme/chall/…/Xc9ZqA  →  status: valid",
          res: { "cm-challenge": challenge("valid") },
          decoded: [sec("STATE", [["challenge", "valid", true], ["authorization", "valid"], ["order", "ready · every authorization done"]])],
        }),
        ev({
          id: "cm26", at: 64600, src: CM, dst: API, layer: "api", size: "0.6 KB", title: "CLEAN UP", path: ["cm.ctrl", "cm.api"],
          says: "cert-manager deletes the solver Pod, its Service and its Ingress. ingress-nginx drops the path.",
          info: "DELETE pod/cm-acme-http-solver-x7k9d · service/… · ingress/…",
          pods: { node1: ["other", "other", "v1", "terminating"] },
          decoded: [sec("REMOVED", [["Pod", SOLVER_POD, true], ["Service and Ingress", "cm-acme-http-solver-9fz2q · …-r5lwm"], ["Challenge finalizer", "finalizer.acme.cert-manager.io · removed now the solver is gone"]])],
        }),
      ],
    },
    {
      title: "SIGNED",
      subtitle: "finalize, then the Secret",
      body: "Back on the cluster view. The order is ready, so cert-manager sends the finalize URL the CSR it has been carrying since the CertificateRequest. Let's Encrypt signs a certificate for shop.example.com, with the public key from the CSR, valid for 90 days, and gives back a URL to fetch it from. cert-manager downloads the chain, the leaf and the intermediate it was signed by, and passes it up the line: the Order is valid, the CertificateRequest is Ready, and the Certificate's controller writes Secret tls-shop with the chain and the private key it parked earlier. The temporary key Secret is deleted.",
      facts: [
        ["FINALIZE", "POST the CSR · order processing, then valid"],
        ["CERTIFICATE", "CN shop.example.com · 90 days · RSA 2048"],
        ["SECRET", "tls-shop · tls.crt (leaf + intermediate) · tls.key"],
        ["RENEWAL TIME", "day 60 · a third of the lifetime left"],
      ],
      view: "cluster",
      focus: ["api", "node1", "letsencrypt", "cm-cert", "cm-cr", "cm-order", "cm-secret"],
      pods: PODS,
      events: [
        ev({
          id: "cm27", at: 64700, src: CM, dst: LE, layer: "net", size: "1.6 KB", title: "FINALIZE", path: ["node1", "letsencrypt"],
          says: "cert-manager sends the CSR to the order's finalize URL.",
          info: `POST ${ACME}/acme/finalize/2318475093/387611542021`,
          decoded: [sec("JWS", [["protected.kid", ACCOUNT], ["payload.csr", "the CSR from tls-shop-1, as base64url DER", true], ["Let's Encrypt checks", "the names in the CSR are exactly the order's"]])],
        }),
        ev({
          id: "cm28", at: 66200, src: LE, dst: CM, layer: "net", size: "0.6 KB", title: "ORDER VALID", path: ["letsencrypt", "node1"],
          says: "Let's Encrypt has signed it. The order is valid and points at the certificate.",
          info: "status: valid",
          decoded: [sec("ORDER", [["status", "processing → valid", true], ["certificate", `${ACME}/acme/cert/04a1f3c2d9b87e65…`]])],
          note: "Let's Encrypt logs every certificate it signs in public Certificate Transparency logs before handing it out. Anyone can search them for certificates issued for your names.",
        }),
        ev({
          id: "cm29", at: 66400, src: LE, dst: CM, layer: "net", size: "3.6 KB", title: "THE CHAIN", path: ["letsencrypt", "node1"],
          says: "cert-manager downloads the certificate chain.",
          info: "POST-as-GET /acme/cert/04a1f3c2…  →  application/pem-certificate-chain",
          decoded: [
            sec("LEAF", [["subject", "CN=shop.example.com"], ["SAN", "DNS:shop.example.com"], ["validity", "90 days", true], ["public key", "the one from the CSR"]]),
            sec("CHAIN", [["then", "the Let's Encrypt intermediate that signed it"], ["not sent", "the root · browsers already have it"]]),
          ],
        }),
        ev({
          id: "cm30", at: 66500, src: CM, dst: API, layer: "api", size: "4.1 KB", title: "ORDER, REQUEST: DONE", path: ["node1", "api"],
          says: "The Order is valid and its Challenge is gone. The CertificateRequest is Ready, with the chain in its status.",
          info: "PATCH orders/…/status · DELETE challenges/… · PATCH certificaterequests/tls-shop-1/status",
          res: { "cm-order": order("valid"), "cm-challenge": null, "cm-cr": cr(1, "Ready · Issued") },
          decoded: [sec("STATUS", [["Order", "state valid · status.certificate set"], ["Challenge", "deleted, once the order is final"], ["CertificateRequest", "conditions[Ready] True · Issued", true]])],
        }),
        ev({
          id: "cm31", at: 66600, src: CM, dst: API, layer: "api", size: "5.6 KB", title: "SECRET TLS-SHOP", path: ["node1", "api"],
          says: "cert-manager writes the chain and the private key into Secret tls-shop, and the Certificate is Ready.",
          info: "POST /api/v1/namespaces/default/secrets  tls-shop",
          res: { "cm-secret": secret("kubernetes.io/tls", "creating"), "cm-cert": cert("Ready · until day 90") },
          decoded: [
            sec("SECRET TLS-SHOP", [["type", "kubernetes.io/tls"], ["data.tls.crt", "leaf + intermediate · PEM", true], ["data.tls.key", `the key from ${NEXT_KEY}, which is now deleted`], ["annotations", "cert-manager.io/certificate-name: tls-shop · issuer-name: letsencrypt-prod"]]),
            sec("CERTIFICATE STATUS", [["conditions[Ready]", "True"], ["notAfter", "day 90"], ["renewalTime", "day 60"], ["revision", "1"]]),
          ],
        }),
      ],
    },
    {
      title: "SERVED",
      subtitle: "ingress-nginx swaps the certificate in",
      body: "ingress-nginx watches every Secret its Ingresses name, tls-shop included, so the new Secret reaches it within a moment. It loads the certificate into memory and starts handing it out for shop.example.com, with no restart and no nginx reload. The next visitor's handshake ends with the real certificate, and the browser's warning is gone. This is the Secret the Ingress and Gateway API lesson started from.",
      facts: [
        ["WATCH", "ADDED Secret tls-shop"],
        ["LOADED", "into memory · no nginx reload"],
        ["SNI", "shop.example.com → tls-shop"],
        ["THE VISITOR SEES", "issued by Let's Encrypt · 90 days left"],
      ],
      view: "cluster",
      focus: ["api", "node1", "lb", "visitor", "shop-ing", "cm-secret"],
      events: [
        ev({
          id: "cm32", at: 66650, src: API, dst: NGINX, layer: "control", size: "5.7 KB", title: "INGRESS-NGINX GETS THE SECRET", path: ["api", "node1"],
          says: "The Secret reaches ingress-nginx through its watch, and it starts serving the certificate.",
          info: "WATCH ADDED Secret tls-shop",
          res: { "cm-secret": secret("kubernetes.io/tls") },
          decoded: [sec("INGRESS-NGINX", [["certificate for shop.example.com", "fake self-signed → Let's Encrypt", true], ["how", "kept in memory and picked per handshake · no reload"], ["the private key", "only in the Secret and in this Pod"]])],
        }),
        ev({
          id: "cm33", at: 90000, src: "visitor", dst: NGINX, layer: "net", size: "337 B", title: "CLIENTHELLO", path: ["visitor", "node1"],
          says: "A visitor opens https://shop.example.com. The ClientHello names the host.",
          info: "TLS ClientHello · server_name = shop.example.com",
          frame: [layer("Ethernet", "MACs", 14), layer("IPv4", `${VISITOR} → 10.244.1.20`, 20), layer("TCP", "52910 → 443", 20), layer("TLS", "ClientHello", 283)],
          decoded: [sec("TLS CLIENTHELLO", [["server_name (SNI)", "shop.example.com", true], ["through", "the load balancer, to the controller Pod on node-1"]])],
        }),
        ev({
          id: "cm34", at: 90012, src: NGINX, dst: "visitor", layer: "net", size: "3.4 KB", title: "THE NEW CERTIFICATE", path: ["node1", "visitor"],
          says: "ingress-nginx answers with the certificate from tls-shop, and the browser trusts it.",
          info: "TLS ServerHello · Certificate · CertificateVerify · Finished",
          frame: [layer("Ethernet", "MACs", 14), layer("IPv4", `10.244.1.20 → ${VISITOR}`, 20), layer("TCP", "443 → 52910", 20), layer("TLS", "ServerHello · Certificate · Finished", 3300)],
          decoded: [
            sec("CERTIFICATE", [["subject", "CN=shop.example.com"], ["issuer", "a Let's Encrypt intermediate", true], ["valid for", "90 days"]]),
            sec("VISITOR CHECKS", [["chain", "intermediate → a root the browser already trusts"], ["name", "matches shop.example.com"]]),
          ],
        }),
      ],
    },
    {
      title: "SIXTY DAYS LATER",
      subtitle: "it all happens again",
      body: "Nobody has to remember the expiry date. At day 60, a third of the lifetime before notAfter, the Certificate's renewalTime arrives and its controller sets Issuing again. Because rotationPolicy is Always, it makes a fresh private key, then a CertificateRequest with the next revision number, tls-shop-2. The rest is the same road: an Order, an HTTP-01 Challenge, a solver for a few seconds, a fetch from Let's Encrypt, a signed chain. Secret tls-shop is updated in place, and ingress-nginx serves the new certificate from the next handshake on. Let's Encrypt is shortening its certificates, toward 45 days by 2028; renewing at two thirds of the lifetime keeps working whatever the number is.",
      facts: [
        ["TRIGGER", "renewalTime · notAfter minus a third of the duration"],
        ["NEW", "private key · CertificateRequest tls-shop-2 · Order · Challenge"],
        ["SECRET", "tls-shop updated in place"],
        ["IF IT FAILS", "retries with backoff · 30 days of slack before expiry"],
      ],
      view: "cluster",
      focus: ["api", "node1", "letsencrypt", "cm-cert", "cm-cr", "cm-secret"],
      events: [
        ev({
          id: "cm35", at: RENEW, src: CM, dst: API, layer: "api", size: "0.4 KB", title: "RENEWAL TIME", path: ["node1", "api"],
          says: "renewalTime has come, so the Certificate's controller sets Issuing again.",
          info: "PATCH certificates/tls-shop/status",
          res: { "cm-cert": cert("Issuing · renewal") },
          decoded: [sec("STATUS", [["conditions[Issuing]", "True · Renewing certificate as renewal was scheduled", true], ["conditions[Ready]", "still True · the old certificate has 30 days left"]])],
        }),
        ev({
          id: "cm36", at: RENEW + 200, src: CM, dst: API, layer: "api", size: "2.2 KB", title: "A NEW KEY, A NEW REQUEST", path: ["node1", "api"],
          says: "It makes a new private key and CertificateRequest tls-shop-2, and the ACME round trip starts over.",
          info: "POST secrets (next private key) · POST certificaterequests  tls-shop-2",
          res: { "cm-cr": cr(2, "Approved · new Order", "creating") },
          decoded: [
            sec("REVISION 2", [["private key", "new · rotationPolicy Always", true], ["CertificateRequest", "tls-shop-2 · revision 1 is kept, up to revisionHistoryLimit"], ["then", "Order, authorization, Challenge, solver, validation, finalize"]]),
            sec("AUTHORIZATION", [["the one from day 0", "long expired"], ["so", "a new HTTP-01 challenge, as before"]]),
          ],
        }),
        ev({
          id: "cm37", at: RENEW + 6800, src: LE, dst: CM, layer: "net", size: "3.6 KB", title: "A NEW CHAIN", path: ["letsencrypt", "node1"],
          says: "Some seconds later the new chain comes back, valid for another 90 days.",
          info: "POST-as-GET /acme/cert/…  →  application/pem-certificate-chain",
          decoded: [sec("LEAF", [["subject", "CN=shop.example.com"], ["valid", "day 60 to day 150", true], ["serial", "a new one · the old certificate is not revoked, it simply runs out"]])],
        }),
        ev({
          id: "cm38", at: RENEW + 7000, src: CM, dst: API, layer: "api", size: "5.6 KB", title: "SECRET UPDATED", path: ["node1", "api"],
          says: "cert-manager updates Secret tls-shop in place. ingress-nginx picks it up through its watch.",
          info: "PUT /api/v1/namespaces/default/secrets/tls-shop",
          res: { "cm-cr": cr(2, "Ready · Issued"), "cm-cert": cert("Ready · until day 150"), "cm-secret": secret("renewed · revision 2") },
          decoded: [
            sec("SECRET TLS-SHOP", [["tls.crt", "the new chain", true], ["tls.key", "the new key"], ["the next handshake", "gets the new certificate"]]),
            sec("CERTIFICATE STATUS", [["revision", "2"], ["notAfter", "day 150"], ["renewalTime", "day 120"]]),
          ],
          note: "ingress-nginx was retired in March 2026 and gets no more releases. Nothing here depends on it: cert-manager solves HTTP-01 the same way through the Gateway API, with an HTTPRoute in place of the solver's Ingress, and a Gateway's listener names the TLS Secret.",
        }),
      ],
    },
  ],
  timing: [
    { value: "t1", label: "account registered", layer: "net", start: 0, duration: 1000 },
    { value: "t2", label: "annotation to CertificateRequest", layer: "api", start: 60000, duration: 160 },
    { value: "t3", label: "order to valid challenge", layer: "net", start: 60200, duration: 4300 },
    { value: "t4", label: "finalize to Secret", layer: "net", start: 64700, duration: 1900 },
  ],
  timingNote: "Times from one illustrative run. Most of the wait is the solver Pod starting and Let's Encrypt fetching from several places; on a busy day either can take longer.",
  summary: {
    title: "PROOF, THEN A SIGNATURE",
    body: "cert-manager turns a certificate into a chain of ordinary objects, each one step of the work: a Certificate says what you want, a CertificateRequest carries the CSR, an Order and a Challenge mirror the conversation with Let's Encrypt. The proof is simple: Let's Encrypt hands out a token, and someone who controls shop.example.com must serve it back, built with the account's key, at a URL anyone on the internet can fetch. A solver Pod and a one-path Ingress do that for a few seconds. The private key is made in the cluster and never leaves it. And because every step is an object with a status, a stuck certificate is a kubectl describe away, and a renewal is the same road, taken again at day 60.",
    facts: [
      ["OBJECTS", "Certificate → CertificateRequest → Order → Challenge → Secret"],
      ["PROOF", "HTTP-01 · the token and the account key's thumbprint, on port 80"],
      ["PRIVATE KEY", "made in the cluster · only the CSR goes out"],
      ["NEXT", "Kyverno policies"],
    ],
  },
}
