import type { Lesson } from "../types"
import { ev, sec } from "./helpers"

const API = "kube-apiserver"
const CI = "github actions"
const REG = "registry.example.com"
const SIGSTORE = "sigstore"
const KYV = "kyverno admission"
const DEPLOY = "deployment ctrl"
const RS = "replicaset ctrl"
const MUT = "ivpol.mutate.kyverno.svc-fail"
const VAL = "ivpol.validate.kyverno.svc-fail"
const IMAGE = "registry.example.com/shop/web"
const DIGEST = "sha256:4f1c…9a2e"
const FORGED = "sha256:9b77…c310"
const SIG_TAG = "sha256-4f1c…9a2e.sig"
const RULE = "images.containers.map(i, verifyImageSignatures(i, [attestors.release])).all(n, n > 0)"
const WORKFLOW = "https://github.com/shop/web/.github/workflows/release.yml@refs/heads/main"

export const signedImages: Lesson = {
  id: "signed-images",
  title: "Only signed images",
  subtitle: "cosign, checked at admission",
  category: "security",
  seo: {
    title: "Verify image signatures with cosign and Kyverno",
    description: "How a cosign signature is made in CI, stored next to the image, and checked by Kyverno before a Pod is saved, and why the tag becomes a digest.",
  },
  actors: ["you", "cp", "node1", "node2", "ci", "registry", "sigstore", "web-deploy", "web-rs", "web-rs2", "sig-ivpol"],
  opens: { api: "admission" },
  extras: ["g.kyverno", "g.engine", "g.registry"],
  pods: { node1: ["other", "v1"], node2: ["other", "v1", "v1"] },
  res: {
    "web-deploy": { kind: "deployment", name: "Deployment web", sub: "1.5.0 · 3 replicas" },
    "web-rs": { kind: "replicaset", name: "ReplicaSet …d8b4", sub: "3/3 · v1.5.0" },
  },
  lanes: {
    [CI]: "CI", cosign: "CI",
    [REG]: "registry",
    [SIGSTORE]: "Sigstore",
    authentication: "API server", authorization: "API server", "mutating admission": "API server", "schema validation": "API server", "validating admission": "API server",
    [KYV]: "admission ctrl", "CEL engine": "admission ctrl", "webhook controller": "admission ctrl",
    "kubelet · node-1": "nodes", "kubelet · node-2": "nodes", "containerd · node-2": "nodes",
  },
  overview: {
    body: "Kubernetes runs whatever image a Pod names. It never asks who built it. A stolen push token, or a tag someone moved, is enough to run someone else's code under your app's name. Signing fixes that in two halves. CI signs the image's digest with a key only it holds. Then a Kyverno policy has the API server refuse any Pod whose image has no valid signature. Follow one release from the build to a running Pod, then a forged one that never gets that far.",
    facts: [
      ["SIGNS", "cosign, in CI, over the image digest"],
      ["STORES", "the signature, in the same registry"],
      ["CHECKS", "Kyverno ImageValidatingPolicy, at admission"],
      ["VERSION", "Kyverno 1.20 · policies.kyverno.io/v1"],
    ],
  },
  steps: [
    {
      title: "SIGNED IN CI",
      subtitle: "a signature for a digest, not a tag",
      body: "A release of web is tagged 1.6.0 and CI builds it. It pushes the image, and the registry answers with the digest, the SHA-256 of the image's manifest. A tag can be moved to another image at any time. A digest can't: change one byte and you get a different digest. So cosign signs the digest. It writes a small JSON document that names the image and its digest, signs it with a private key that only CI holds, logs the signature in Rekor, a public log, and pushes it to the registry beside the image.",
      facts: [
        ["TAG", "1.6.0 · a name that can be moved"],
        ["DIGEST", `${DIGEST} · fixed by the content`],
        ["SIGNED", "the digest, with CI's private key"],
        ["STORED AT", `the tag ${SIG_TAG}`],
      ],
      view: "cluster",
      focus: ["ci", "registry", "sigstore", "api", "node1"],
      events: [
        ev({
          id: "si1", at: 0, src: CI, dst: REG, layer: "net", size: "48 MB", title: "PUSH THE IMAGE", path: ["ci", "registry"],
          says: "CI pushes web 1.6.0. The registry answers with its digest.",
          info: `PUT /v2/shop/web/manifests/1.6.0 → Docker-Content-Digest: ${DIGEST}`,
          decoded: [
            sec("PUSH", [["layers", "4 blobs, uploaded first"], ["manifest", "lists the layers and the config by digest"], ["tag", "1.6.0 → points at the manifest"]]),
            sec("RESPONSE", [["status", "201 Created"], ["Docker-Content-Digest", DIGEST, true]]),
          ],
          note: "The digest is the SHA-256 of the manifest, and the manifest lists each layer by its own digest. So one digest pins every byte of the image.",
        }),
        ev({
          id: "si2", at: 4000, src: "cosign", dst: "cosign", layer: "control", size: " - ", title: "SIGN THE DIGEST", path: ["ci", "ci"],
          says: "cosign writes down what it vouches for, and signs that.",
          info: `cosign sign --key env://COSIGN_KEY ${IMAGE}@${DIGEST}`,
          decoded: [
            sec("PAYLOAD · WHAT IS SIGNED", [["critical.identity.docker-reference", IMAGE], ["critical.image.docker-manifest-digest", DIGEST, true], ["critical.type", "cosign container image signature"]]),
            sec("SIGNATURE", [["algorithm", "ECDSA P-256 over SHA-256 of the payload"], ["private key", "a CI secret, never in the cluster", true], ["public key", "given to the cluster's policy"]]),
          ],
          note: "Sign by digest, as here. If you sign web:1.6.0, cosign looks up the digest first, and whatever the tag points at that moment gets signed.",
        }),
        ev({
          id: "si3", at: 4300, src: "cosign", dst: SIGSTORE, layer: "net", size: "1.2 KB", title: "LOGGED IN REKOR", path: ["ci", "sigstore"],
          says: "cosign records the signature in Rekor, a public log nobody can quietly edit.",
          info: "POST https://rekor.sigstore.dev/api/v1/log/entries",
          decoded: [
            sec("REKOR ENTRY", [["kind", "hashedrekord"], ["holds", "the payload's hash, the signature, the public key"], ["logIndex", "182945301"]]),
            sec("RECEIPT", [["signedEntryTimestamp", "Rekor's signature over the entry and its time", true], ["kept", "in the signature, so checking needs no call to Rekor"]]),
          ],
          note: "The log lets you find every signature ever made with your key, including any made by someone who stole it.",
        }),
        ev({
          id: "si4", at: 4600, src: "cosign", dst: REG, layer: "net", size: "1.8 KB", title: "THE SIGNATURE GOES BESIDE IT", path: ["ci", "registry"],
          says: "The signature is pushed as a tiny image of its own, named after the digest.",
          info: `PUT /v2/shop/web/manifests/${SIG_TAG}`,
          decoded: [
            sec("SIGNATURE MANIFEST", [["tag", SIG_TAG, true], ["layer", "the payload, application/vnd.dev.cosign.simplesigning.v1+json"], ["annotation dev.cosignproject.cosign/signature", "MEUCIQ…"], ["annotation dev.sigstore.cosign/bundle", "the Rekor receipt"]]),
            sec("HOW IT IS FOUND", [["from", "the image digest, never from 1.6.0"], ["so", "moving the tag can't move the signature"]]),
          ],
          note: "Newer cosign releases can store the signature as an OCI 1.1 referrer of the image instead of under a tag. The idea doesn't change: the signature is found from the digest.",
        }),
      ],
    },
    {
      title: "THE POLICY",
      subtitle: "which images, which key",
      body: "Kyverno is already running, as in the Kyverno lesson. You give it an ImageValidatingPolicy. It names the images it covers, everything under registry.example.com/shop, and an attestor: the public key that matches CI's private key. Its rule says every such image must carry at least one valid signature, and Deny means a failure blocks the request. Kyverno checks the policy, then registers two webhooks for Pods and everything that makes Pods. One may change the object, the other only judges it.",
      facts: [
        ["KIND", "ImageValidatingPolicy signed-images"],
        ["MATCHES", "registry.example.com/shop/*"],
        ["ATTESTOR", "cosign · CI's public key"],
        ["WEBHOOKS", "one mutating, one validating"],
      ],
      view: "cluster",
      focus: ["you", "api", "etcd", "node1", "sig-ivpol"],
      events: [
        ev({
          id: "si5", at: 60000, src: "kubectl", dst: API, layer: "api", size: "1.3 KB", title: "APPLY THE POLICY", path: ["you", "api"],
          says: "You write down which images must be signed, and by whom.",
          info: "POST /apis/policies.kyverno.io/v1/imagevalidatingpolicies",
          decoded: [
            sec("BODY · IMAGEVALIDATINGPOLICY", [["metadata.name", "signed-images"], ["spec.validationActions", "[Deny]", true], ["spec.matchConstraints", "CREATE, UPDATE · v1 pods"], ["spec.matchImageReferences", "glob: registry.example.com/shop/*", true], ["spec.validationConfigurations", "mutateDigest: true · verifyDigest: true · required: true"]]),
            sec("SPEC.ATTESTORS[0]", [["name", "release"], ["cosign.key.data", "-----BEGIN PUBLIC KEY----- MFkwEw…", true]]),
            sec("SPEC.VALIDATIONS[0]", [["expression", RULE, true], ["message", "image is not signed by the release pipeline"]]),
          ],
          note: "Images that don't match, such as docker.io/library/redis, aren't checked at all. Widen the glob, or add a second policy that blocks other registries.",
        }),
        ev({
          id: "si6", at: 60004, src: API, dst: KYV, layer: "control", size: "1.9 KB", title: "IS THE POLICY VALID?", path: ["api", "node1"],
          says: "Kyverno checks the policy first: the expression must compile and the key must parse.",
          info: "POST https://kyverno-svc.kyverno.svc:443/policyvalidate",
          decoded: [sec("POLICY WEBHOOK", [["CEL", "compiles"], ["public key", "ECDSA P-256 · parses", true]])],
        }),
        ev({
          id: "si7", at: 60008, src: KYV, dst: API, layer: "control", size: "0.2 KB", title: "IT IS", path: ["node1", "api"],
          says: "It is, so the API server creates the policy.",
          info: "AdmissionReview response · allowed: true",
          res: { "sig-ivpol": { kind: "policy", name: "signed-images", sub: "Deny · key", state: "creating" } },
          decoded: [sec("ADMISSIONREVIEW · RESPONSE", [["allowed", "true", true]])],
        }),
        ev({
          id: "si8", at: 60010, src: API, dst: "etcd", layer: "state", size: "1.5 KB", title: "POLICY SAVED", path: ["api", "etcd"],
          says: "The policy is an object in etcd, like any other.",
          info: "put /registry/policies.kyverno.io/imagevalidatingpolicies/signed-images",
          res: { "sig-ivpol": { kind: "policy", name: "signed-images", sub: "Deny · key", state: "active" } },
          decoded: [sec("KEY", [["imagevalidatingpolicies/signed-images", "stored"]])],
        }),
        ev({
          id: "si9", at: 60200, src: "webhook controller", dst: API, layer: "control", size: "4.6 KB", title: "TWO WEBHOOKS", path: ["node1", "api"],
          says: "Kyverno asks to be called twice for each Pod: once to change it, once to judge it.",
          info: "PUT mutatingwebhookconfigurations/… · PUT validatingwebhookconfigurations/…",
          decoded: [
            sec("MUTATING", [["name", MUT], ["does", "turns each tag into a digest", true]]),
            sec("VALIDATING", [["name", VAL], ["does", "checks the signature of each image", true]]),
            sec("BOTH", [["rules", "pods · deployments · replicasets · statefulsets · daemonsets · jobs · cronjobs"], ["failurePolicy", "Fail"], ["namespaceSelector", "not kube-system, not kyverno"]]),
          ],
        }),
      ],
    },
    {
      title: "CHECKED ON THE WAY IN",
      subtitle: "pinned first, judged after",
      body: "You deploy the release by its tag. In mutating admission, Kyverno asks the registry what 1.6.0 points to right now and rewrites the image to that digest. Then, in validating admission, it fetches the signature stored under that digest. It checks it with the public key, checks that the signed digest is the one in the object, and checks Rekor's receipt. All three hold, so the answer is yes, and the Deployment is saved with the digest in it.",
      facts: [
        ["YOU SENT", "…/shop/web:1.6.0"],
        ["SAVED", `…/shop/web:1.6.0@${DIGEST}`],
        ["CHECKED", "signature · digest · Rekor receipt"],
        ["CACHED", "the result, so the next Pod is fast"],
      ],
      view: "admission",
      focus: ["g.client", "g.mutate", "g.schema", "g.validate", "g.etcd", "g.kyverno", "g.engine", "g.registry"],
      events: [
        ev({
          id: "si10", at: 120000, src: "kubectl", dst: "mutating admission", layer: "api", size: "0.3 KB", title: "DEPLOY BY TAG", path: ["g.client", "g.mutate"],
          says: "You set the new version the way you always have, by tag.",
          info: `kubectl set image deployment/web web=${IMAGE}:1.6.0`,
          decoded: [sec("SO FAR", [["authentication", "ok"], ["authorization", "ok · patch deployments"], ["image", `${IMAGE}:1.6.0`, true]])],
        }),
        ev({
          id: "si11", at: 120004, src: "mutating admission", dst: KYV, layer: "control", size: "7.6 KB", title: "MAY KYVERNO CHANGE IT?", path: ["g.mutate", "g.kyverno"],
          says: "The API server sends the Deployment to Kyverno's mutating webhook and waits.",
          info: "POST https://kyverno-svc.kyverno.svc:443/ivpol/mutate/signed-images?timeout=10s",
          decoded: [sec("ADMISSIONREVIEW · REQUEST", [["webhook", MUT], ["operation", "UPDATE"], ["object", "Deployment web, as it would be saved"]])],
        }),
        ev({
          id: "si12", at: 120006, src: KYV, dst: REG, layer: "net", size: "0.6 KB", title: "WHAT IS 1.6.0 TODAY?", path: ["g.kyverno", "g.registry"],
          says: "Kyverno asks the registry which digest the tag points to.",
          info: "HEAD /v2/shop/web/manifests/1.6.0",
          decoded: [sec("RESPONSE", [["status", "200 OK"], ["Docker-Content-Digest", DIGEST, true]])],
        }),
        ev({
          id: "si13", at: 120040, src: KYV, dst: "mutating admission", layer: "control", size: "0.4 KB", title: "PIN IT", path: ["g.kyverno", "g.mutate"],
          says: "Kyverno answers yes, with a patch that adds the digest.",
          info: "AdmissionReview response · allowed: true · patchType JSONPatch",
          decoded: [
            sec("PATCH", [["op", "replace"], ["path", "/spec/template/spec/containers/0/image"], ["value", `${IMAGE}:1.6.0@${DIGEST}`, true]]),
            sec("WHY", [["after this", "the object names exact bytes, not a tag"], ["setting", "spec.validationConfigurations.mutateDigest: true"]]),
          ],
        }),
        ev({
          id: "si14", at: 120044, src: "schema validation", dst: "validating admission", layer: "api", size: "1.2 KB", title: "SCHEMA, THEN JUDGES", path: ["g.mutate", "g.validate"],
          says: "The patched Deployment passes the schema and reaches validating admission.",
          info: "schema: ok",
          decoded: [sec("OBJECT NOW", [["image", `…/shop/web:1.6.0@${DIGEST}`, true]])],
        }),
        ev({
          id: "si15", at: 120048, src: "validating admission", dst: KYV, layer: "control", size: "7.7 KB", title: "IS IT SIGNED?", path: ["g.validate", "g.kyverno"],
          says: "Now the validating webhook gets the final object, digest and all.",
          info: "POST https://kyverno-svc.kyverno.svc:443/ivpol/validate/signed-images?timeout=10s",
          decoded: [sec("ADMISSIONREVIEW · REQUEST", [["webhook", VAL], ["object", "Deployment web, after every mutation"]])],
          note: "Checking in the validating webhook means no other webhook can change the image after Kyverno has judged it.",
        }),
        ev({
          id: "si16", at: 120050, src: "CEL engine", dst: REG, layer: "net", size: "1.8 KB", title: "FETCH THE SIGNATURE", path: ["g.engine", "g.registry"],
          says: "The rule calls verifyImageSignatures, which fetches the signature stored under the digest.",
          info: `GET /v2/shop/web/manifests/${SIG_TAG}`,
          decoded: [sec("FOUND", [["signatures", "1"], ["payload", "1 layer, 0.3 KB"], ["Rekor receipt", "present"]])],
        }),
        ev({
          id: "si17", at: 120090, src: "CEL engine", dst: KYV, layer: "control", size: " - ", title: "THREE CHECKS", path: ["g.engine", "g.kyverno"],
          says: "The signature matches the key, it covers this digest, and Rekor saw it.",
          info: `${RULE.slice(0, 48)}… → true`,
          decoded: [
            sec("VERIFY", [["signature", "valid for the public key in the policy", true], ["payload digest", `${DIGEST} = the object's digest`, true], ["Rekor receipt", "valid for Rekor's public key"]]),
            sec("RESULT", [["verifyImageSignatures", "1 valid signature"], ["rule", "true"], ["cache", "kept for later Pods of the same image"]]),
          ],
          note: "Kyverno keeps Rekor's public key and other Sigstore roots it downloaded when it started, so this check makes no outside call.",
        }),
        ev({
          id: "si18", at: 120094, src: KYV, dst: "validating admission", layer: "control", size: "0.2 KB", title: "ALLOWED", path: ["g.kyverno", "g.validate"],
          says: "Kyverno says yes.",
          info: "AdmissionReview response · allowed: true",
          decoded: [sec("ADMISSIONREVIEW · RESPONSE", [["allowed", "true", true]])],
        }),
        ev({
          id: "si19", at: 120098, src: "validating admission", dst: "etcd", layer: "state", size: "1.5 KB", title: "SAVED, WITH THE DIGEST", path: ["g.validate", "g.etcd"],
          says: "The Deployment is saved, pinned to the bytes that were signed.",
          info: "put /registry/deployments/default/web",
          res: { "web-deploy": { kind: "deployment", name: "Deployment web", sub: "1.6.0@sha256 · 3 replicas" } },
          decoded: [sec("SAVED IMAGE", [["spec.template.spec.containers[0].image", `${IMAGE}:1.6.0@${DIGEST}`, true]])],
        }),
      ],
    },
    {
      title: "PINNED, THEN PULLED",
      subtitle: "the node gets the bytes that were checked",
      body: "Back in the cluster, the rollout starts as usual. The Deployment controller makes a new ReplicaSet, and its Pods take the same road through admission. The image already carries the digest and the result is in Kyverno's cache, so each check takes about a millisecond. The kubelet then pulls by digest. containerd compares what it downloads with that digest, so even if someone moved the tag a second after the check, the node runs only the image that was signed.",
      facts: [
        ["NEW REPLICASET", "web-…c9f6 · image by digest"],
        ["EACH POD", "checked again · answered from cache"],
        ["PULL", `by digest · ${DIGEST}`],
        ["IF THE TAG MOVES", "running and new Pods don't notice"],
      ],
      view: "cluster",
      focus: ["you", "api", "kcm", "node1", "node2", "registry", "web-deploy", "web-rs", "web-rs2"],
      events: [
        ev({
          id: "si20", at: 121000, src: DEPLOY, dst: API, layer: "api", size: "2.6 KB", title: "A NEW REPLICASET", path: ["kcm", "api"],
          says: "The Deployment controller makes a ReplicaSet for the new template.",
          info: "POST /apis/apps/v1/namespaces/default/replicasets",
          res: { "web-rs2": { kind: "replicaset", name: "ReplicaSet …c9f6", sub: "wants 1 · 1.6.0@sha256", state: "creating" } },
          decoded: [sec("BODY · REPLICASET", [["image", `…/shop/web:1.6.0@${DIGEST}`, true], ["admission", "checked, answered from cache"]])],
        }),
        ev({
          id: "si21", at: 121400, src: RS, dst: API, layer: "api", size: "2.4 KB", title: "A NEW POD", path: ["kcm", "api"],
          says: "Its controller creates the first Pod. Admission checks it too.",
          info: "POST /api/v1/namespaces/default/pods",
          res: { "web-rs2": { kind: "replicaset", name: "ReplicaSet …c9f6", sub: "1 Pod · 1.6.0@sha256" } },
          decoded: [sec("ADMISSION", [["mutating", "image already has a digest, nothing to change"], ["validating", "cache hit · allowed", true], ["took", "≈ 1 ms in Kyverno"]])],
        }),
        ev({
          id: "si22", at: 122500, src: "containerd · node-2", dst: REG, layer: "net", size: "48 MB", title: "PULL BY DIGEST", path: ["node2", "registry"],
          says: "node-2 asks for the image by digest, not by tag.",
          info: `GET /v2/shop/web/manifests/${DIGEST}`,
          pods: { node2: ["other", "v1", "v1", "starting"] },
          decoded: [
            sec("PULL", [["reference", `${IMAGE}@${DIGEST}`, true], ["tag", "kept for people to read, ignored for the pull"]]),
            sec("CONTAINERD", [["manifest", "SHA-256 compared with the digest", true], ["layers", "each compared with its own digest"], ["mismatch", "the pull fails"]]),
          ],
        }),
        ev({
          id: "si23", at: 140000, src: RS, dst: API, layer: "api", size: "2.4 KB", title: "THE ROLLOUT FINISHES", path: ["kcm", "api"],
          says: "One by one the old Pods go and new ones come, each checked and pulled the same way.",
          info: "deployment \"web\" successfully rolled out",
          pods: { node1: ["other", "v2"], node2: ["other", "v2", "v2"] },
          res: {
            "web-rs2": { kind: "replicaset", name: "ReplicaSet …c9f6", sub: "3/3 · 1.6.0@sha256" },
            "web-rs": { kind: "replicaset", name: "ReplicaSet …d8b4", sub: "0 Pods · v1.5.0" },
          },
          decoded: [sec("WEB", [["ReplicaSet …c9f6", "3 Pods, all by digest", true], ["ReplicaSet …d8b4", "scaled to 0"]])],
          note: "The old ReplicaSet still names web:1.5.0 by tag. If you roll back to it, its Pods are checked like any others, and Kyverno pins them on the way in.",
        }),
      ],
    },
    {
      title: "A TAG THAT MOVED",
      subtitle: "the forgery that never starts",
      body: "Someone steals CI's registry token, but not the signing key, which is kept elsewhere. They build their own image and push it as 1.6.0, so the tag now points to it. A teammate, seeing nothing wrong, redeploys by tag. Kyverno pins the tag to the new digest, then looks for a signature stored under it and finds none. The rule is false, so the request is denied. The forged image is never written into the cluster, and the Pods already running keep their digest.",
      facts: [
        ["TAG 1.6.0", `${DIGEST} → ${FORGED}`],
        ["SIGNATURE FOR IT", "none"],
        ["KUBECTL GETS", "denied · the policy's message"],
        ["RUNNING PODS", "untouched · they run by digest"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "node2", "ci", "registry", "sig-ivpol"],
      events: [
        ev({
          id: "si24", at: 400000, src: CI, dst: REG, layer: "drop", size: "51 MB", title: "THE TAG IS OVERWRITTEN", path: ["ci", "registry"],
          says: "With a stolen push token, someone pushes their own image as 1.6.0.",
          info: `PUT /v2/shop/web/manifests/1.6.0 → ${FORGED}`,
          decoded: [
            sec("REGISTRY NOW", [["tag 1.6.0", `${FORGED}`, true], ["old digest", `${DIGEST}, still there, still signed`], ["signature for the new digest", "none", true]]),
          ],
          note: "Immutable tags, which most registries offer, would have refused this push. Signing still matters: it also stops images pushed under new tags.",
        }),
        ev({
          id: "si25", at: 460000, src: "kubectl", dst: API, layer: "api", size: "0.3 KB", title: "REDEPLOY BY TAG", path: ["you", "api"],
          says: "A teammate restarts web from its tag, the way the runbook says.",
          info: `kubectl set image deployment/web web=${IMAGE}:1.6.0`,
          decoded: [sec("REQUEST", [["image", `${IMAGE}:1.6.0`], ["meant", "the release they know"]])],
        }),
        ev({
          id: "si26", at: 460004, src: API, dst: KYV, layer: "control", size: "7.6 KB", title: "PINNED TO THE WRONG BYTES", path: ["api", "node1"],
          says: "The mutating webhook pins the tag to whatever it points to now: the forged digest.",
          info: "POST https://kyverno-svc.kyverno.svc:443/ivpol/mutate/signed-images",
          decoded: [sec("MUTATION", [["registry says", `1.6.0 → ${FORGED}`], ["image", `${IMAGE}:1.6.0@${FORGED}`, true], ["so far", "nothing is judged yet"]])],
        }),
        ev({
          id: "si27", at: 460010, src: KYV, dst: REG, layer: "drop", size: "0.2 KB", title: "NO SIGNATURE", path: ["node1", "registry"],
          says: "The validating webhook looks for a signature under that digest. There isn't one.",
          info: "GET /v2/shop/web/manifests/sha256-9b77…c310.sig → 404",
          decoded: [sec("RESPONSE", [["status", "404 Not Found", true], ["code", "MANIFEST_UNKNOWN"], ["valid signatures", "0"]])],
        }),
        ev({
          id: "si28", at: 460014, src: KYV, dst: API, layer: "drop", size: "0.3 KB", title: "ALLOWED: FALSE", path: ["node1", "api"],
          says: "The rule is false, and the policy says Deny.",
          info: "AdmissionReview response · allowed: false",
          decoded: [sec("ADMISSIONREVIEW · RESPONSE", [["allowed", "false", true], ["status.message", "Policy signed-images failed: image is not signed by the release pipeline"]])],
        }),
        ev({
          id: "si29", at: 460016, src: API, dst: "kubectl", layer: "drop", size: "0.4 KB", title: "DENIED", path: ["api", "you"],
          says: "kubectl prints the policy's message. Nothing was saved.",
          info: `admission webhook "${VAL}" denied the request`,
          decoded: [
            sec("HTTP/2 RESPONSE", [["status", "400 Bad Request", true], ["etcd", "unchanged", true]]),
            sec("STILL RUNNING", [["web Pods", `3 · ${DIGEST}`], ["they would pull", "by digest, so the forgery can't reach them"]]),
          ],
          note: "An unsigned image pushed under a new tag, say 1.6.1-hotfix from a laptop, ends the same way. Without the private key, nothing can make a signature the cluster accepts.",
        }),
      ],
    },
    {
      title: "NO KEY TO LOSE",
      subtitle: "keyless signing, an identity instead",
      body: "A private key can leak too. With keyless signing, CI never holds one for long. The CI job gets a token from GitHub that says which workflow is running. Fulcio, Sigstore's certificate authority, checks it and issues a certificate valid for ten minutes. cosign signs with a fresh key, logs the signature in Rekor and throws the key away. The policy now trusts an identity, not a key: a signature counts only if its certificate names your release workflow and Rekor logged it while the certificate was valid.",
      facts: [
        ["CI PROVES", "who it is, with GitHub's OIDC token"],
        ["FULCIO GIVES", "a certificate for 10 minutes"],
        ["POLICY TRUSTS", "release.yml on main, from GitHub"],
        ["KEYS TO GUARD", "none"],
      ],
      view: "cluster",
      focus: ["you", "api", "node1", "ci", "registry", "sigstore", "sig-ivpol"],
      events: [
        ev({
          id: "si30", at: 600000, src: CI, dst: CI, layer: "control", size: "0.9 KB", title: "A TOKEN FROM GITHUB", path: ["ci", "ci"],
          says: "The release job asks GitHub for a token that says which workflow it is.",
          info: "ACTIONS_ID_TOKEN_REQUEST_URL&audience=sigstore",
          decoded: [sec("OIDC TOKEN · CLAIMS", [["iss", "https://token.actions.githubusercontent.com"], ["sub", "repo:shop/web:ref:refs/heads/main"], ["job_workflow_ref", "shop/web/.github/workflows/release.yml@refs/heads/main", true], ["aud", "sigstore"]])],
          note: "The workflow needs permissions: id-token: write to ask for it. The token lasts a few minutes.",
        }),
        ev({
          id: "si31", at: 600400, src: "cosign", dst: SIGSTORE, layer: "net", size: "2.1 KB", title: "A CERTIFICATE FROM FULCIO", path: ["ci", "sigstore"],
          says: "cosign makes a fresh key pair and sends the public half with the token to Fulcio.",
          info: "POST https://fulcio.sigstore.dev/api/v2/signingCert",
          decoded: [
            sec("FULCIO CHECKS", [["token", "signed by GitHub's issuer"], ["proof", "a signature with the new key"]]),
            sec("CERTIFICATE", [["subject", WORKFLOW, true], ["issuer extension", "https://token.actions.githubusercontent.com"], ["valid for", "10 minutes", true]]),
          ],
        }),
        ev({
          id: "si32", at: 600900, src: "cosign", dst: SIGSTORE, layer: "net", size: "2.4 KB", title: "SIGNED AND LOGGED", path: ["ci", "sigstore"],
          says: "cosign signs the digest, logs signature and certificate in Rekor, and forgets the key.",
          info: "POST https://rekor.sigstore.dev/api/v1/log/entries",
          decoded: [sec("REKOR ENTRY", [["holds", "the signature and the certificate"], ["integratedTime", "inside the certificate's 10 minutes", true], ["private key", "deleted, never written to disk"]])],
        }),
        ev({
          id: "si33", at: 601200, src: "cosign", dst: REG, layer: "net", size: "3.6 KB", title: "SIGNATURE AND CERTIFICATE", path: ["ci", "registry"],
          says: "The signature goes beside the image as before, now with the certificate.",
          info: `PUT /v2/shop/web/manifests/${SIG_TAG}`,
          decoded: [sec("SIGNATURE MANIFEST", [["annotation dev.sigstore.cosign/certificate", "the Fulcio certificate", true], ["annotation dev.sigstore.cosign/bundle", "the Rekor receipt"]])],
        }),
        ev({
          id: "si34", at: 660000, src: "kubectl", dst: API, layer: "api", size: "0.6 KB", title: "TRUST THE WORKFLOW", path: ["you", "api"],
          says: "You swap the key in the policy for an identity.",
          info: "PATCH imagevalidatingpolicies/signed-images",
          res: { "sig-ivpol": { kind: "policy", name: "signed-images", sub: "Deny · keyless", state: "active" } },
          decoded: [sec("SPEC.ATTESTORS[0].COSIGN", [["key", "removed"], ["keyless.identities[0].subject", WORKFLOW, true], ["keyless.identities[0].issuer", "https://token.actions.githubusercontent.com", true]])],
          note: "Name the exact workflow and branch. A subject that matches any workflow in the repository lets a pull request's job sign images too.",
        }),
        ev({
          id: "si35", at: 700000, src: KYV, dst: REG, layer: "net", size: "3.6 KB", title: "CHECKED BY IDENTITY", path: ["node1", "registry"],
          says: "On the next deploy, Kyverno checks who signed, not which key.",
          info: `GET /v2/shop/web/manifests/${SIG_TAG}`,
          decoded: [
            sec("VERIFY", [["certificate", "chains to Fulcio's root"], ["subject and issuer", "match the policy", true], ["Rekor time", "inside the certificate's 10 minutes", true], ["signature", "valid for the certificate's key"]]),
            sec("RESULT", [["allowed", "true"]]),
          ],
        }),
      ],
    },
  ],
  timingNote: "The times show order and scale. How long a check takes depends on the registry and on Kyverno's cache.",
  timing: [
    { value: "t1", label: "push, sign, log", layer: "net", start: 0, duration: 4600 },
    { value: "t2", label: "policy saved, webhooks registered", layer: "control", start: 60000, duration: 200 },
    { value: "t3", label: "pinned, verified, saved", layer: "control", start: 120000, duration: 98 },
    { value: "t4", label: "rollout by digest", layer: "api", start: 121000, duration: 19000 },
    { value: "t5", label: "forged tag denied", layer: "drop", start: 460000, duration: 16 },
    { value: "t6", label: "keyless sign", layer: "net", start: 600000, duration: 1200 },
  ],
  summary: {
    title: "SIGNED BYTES, OR NOTHING",
    body: "A tag is a name anyone with push access can move. A digest is the content itself. cosign signs the digest in CI and keeps the signature beside the image, and Kyverno, sitting in the API server's path, does two things to every Pod's image. It pins the tag to a digest, then refuses the request unless that digest carries a signature it trusts. Because the saved object holds the digest, every node pulls exactly what was checked. Keyless signing goes further and replaces the key with an identity: this workflow, on this branch.",
    facts: [
      ["SIGN", "the digest, in CI"],
      ["PIN", "tag → digest, in mutating admission"],
      ["VERIFY", "signature, in validating admission"],
      ["NEXT", "Quotas and defaults for a tenant"],
    ],
  },
}
