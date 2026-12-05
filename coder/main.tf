# Coder workspace template: the full Instant Reimbursement stack in one click.
#
#   coder templates push reimburse -d coder/
#   coder create my-ws --template reimburse
#
# Each workspace gets: Node 22 + the repo checked out + deps installed, its own MongoDB 7 replica set
# (change streams work, same as Atlas), a seeded demo database, `next dev` on :3000 exposed as the
# "Dashboard" app, and VS Code in the browser. Mode "scoring-agent" instead runs agent B's scorer
# over the 5k-charge dataset inside the workspace and reports precision/latency as workspace metadata.
# See README "Coder" for the governance story.

terraform {
  required_providers {
    coder = {
      source  = "coder/coder"
      version = ">= 2.4"
    }
    docker = {
      source  = "kreuzwerker/docker"
      version = ">= 3.0"
    }
  }
}

provider "docker" {}
provider "coder" {}

data "coder_provisioner" "me" {}
data "coder_workspace" "me" {}
data "coder_workspace_owner" "me" {}

# ---------- parameters ----------

data "coder_parameter" "repo" {
  name         = "repo"
  display_name = "Repository"
  description  = "Git URL of the app"
  type         = "string"
  default      = "https://github.com/Carl-Simea/Exreim.git"
  mutable      = false
  order        = 1
}

data "coder_parameter" "branch" {
  name         = "branch"
  display_name = "Branch"
  type         = "string"
  default      = "main"
  mutable      = true
  order        = 2
}

data "coder_parameter" "mode" {
  name         = "mode"
  display_name = "Workspace mode"
  description  = "dev: full stack + dashboard. scoring-agent: run the scorer over the 5k-charge dataset, nothing exposed."
  type         = "string"
  default      = "dev"
  mutable      = true
  order        = 3
  option {
    name  = "Full-stack dev"
    value = "dev"
    icon  = "/icon/code.svg"
  }
  option {
    name  = "Governed scoring agent"
    value = "scoring-agent"
    icon  = "/icon/shield.svg"
  }
}

data "coder_parameter" "gemini_key" {
  name         = "gemini_key"
  display_name = "Gemini API key (optional)"
  description  = "Leave empty to run every sponsor adapter on its mock. Stored as a workspace secret, never written to the repo."
  type         = "string"
  default      = ""
  mutable      = true
  ephemeral    = true
  order        = 4
}

data "coder_parameter" "cpu" {
  name         = "cpu"
  display_name = "CPU cores"
  type         = "number"
  default      = "2"
  mutable      = true
  order        = 5
  validation {
    min = 1
    max = 8
  }
}

locals {
  name      = lower("reimburse-${data.coder_workspace_owner.me.name}-${data.coder_workspace.me.name}")
  mongo_uri = "mongodb://mongo:27017/reimburse?replicaSet=rs0&directConnection=true"
  agent     = data.coder_parameter.mode.value == "scoring-agent"
}

# ---------- agent ----------

resource "coder_agent" "main" {
  arch = data.coder_provisioner.me.arch
  os   = "linux"
  dir  = "/home/node/app"

  env = {
    MONGODB_URI        = local.mongo_uri
    GEMINI_API_KEY     = data.coder_parameter.gemini_key.value
    NEXT_PUBLIC_APP_URL = "https://dashboard--main--${lower(data.coder_workspace.me.name)}--${lower(data.coder_workspace_owner.me.name)}.${replace(data.coder_workspace.me.access_url, "/^https?:\\/\\//", "")}"
    DEMO_MODE          = "1"
    NEXT_TELEMETRY_DISABLED = "1"
  }

  startup_script          = <<-EOT
    set -eu
    cd /home/node
    if [ ! -d app/.git ]; then
      git clone --depth 50 --branch "${data.coder_parameter.branch.value}" "${data.coder_parameter.repo.value}" app
    fi
    cd app
    git fetch --depth 50 origin "${data.coder_parameter.branch.value}" && git checkout -q "${data.coder_parameter.branch.value}" || true
    npm ci --no-audit --no-fund

    # wait for the workspace's own mongo replica set
    for i in $(seq 1 60); do
      node -e "require('mongodb').MongoClient.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:1000}).then(c=>c.close()).then(()=>process.exit(0),()=>process.exit(1))" && break
      sleep 1
    done

    if [ "${local.agent}" = "true" ]; then
      npm run dataset -- --db reimburse_dataset
    else
      npm run seed
    fi
  EOT

  metadata {
    display_name = "CPU"
    key          = "cpu"
    script       = "coder stat cpu"
    interval     = 10
    timeout      = 1
  }
  metadata {
    display_name = "Memory"
    key          = "mem"
    script       = "coder stat mem"
    interval     = 10
    timeout      = 1
  }
  metadata {
    display_name = "Scorer: work precision"
    key          = "precision"
    script       = <<-EOT
      node -e 'try { const r = require("/home/node/app/eval-coder.json"); console.log((r.workPrecision * 100).toFixed(1) + "% · unsure " + (r.unsureRate * 100).toFixed(1) + "% · p50 " + r.latencyMs.p50 + "ms") } catch { console.log("not run yet") }'
    EOT
    interval     = 30
    timeout      = 2
  }
}

# dev mode: run the app
resource "coder_script" "dev_server" {
  count              = local.agent ? 0 : 1
  agent_id           = coder_agent.main.id
  display_name       = "next dev"
  icon               = "/icon/nodejs.svg"
  run_on_start       = true
  start_blocks_login = false
  script             = "cd /home/node/app && nohup npm run dev -- -p 3000 > /tmp/next.log 2>&1 &"
}

# scoring-agent mode: run agent B's scorer over the dataset, results land in workspace metadata
resource "coder_script" "scoring_agent" {
  count              = local.agent ? 1 : 0
  agent_id           = coder_agent.main.id
  display_name       = "scoring agent eval"
  icon               = "/icon/shield.svg"
  run_on_start       = true
  start_blocks_login = false
  script             = <<-EOT
    cd /home/node/app
    MONGODB_URI="mongodb://mongo:27017/reimburse_dataset?replicaSet=rs0&directConnection=true" \
      npx tsx scripts/eval/mongo.ts --json eval-coder.json > /tmp/eval.log 2>&1
  EOT
}

resource "coder_app" "dashboard" {
  count        = local.agent ? 0 : 1
  agent_id     = coder_agent.main.id
  slug         = "dashboard"
  display_name = "Dashboard"
  icon         = "/emojis/1f4b8.png"
  url          = "http://localhost:3000"
  subdomain    = true
  share        = "owner"
  healthcheck {
    url       = "http://localhost:3000/"
    interval  = 10
    threshold = 30
  }
}

module "code-server" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/coder/code-server/coder"
  version  = "~> 1.0"
  agent_id = coder_agent.main.id
  folder   = "/home/node/app"
  order    = 1
}

# ---------- infrastructure ----------

resource "docker_network" "ws" {
  name = local.name
  # one private network per workspace: the app and its mongo see each other, nothing else does.
  # Mongo publishes no ports; the only way in is through the Coder agent (SSH, apps, port-forward).
}

resource "docker_volume" "home" {
  name = "${local.name}-home"
  lifecycle {
    ignore_changes = all
  }
}

resource "docker_volume" "mongo" {
  name = "${local.name}-mongo"
  lifecycle {
    ignore_changes = all
  }
}

resource "docker_image" "node" {
  name = "node:22-bookworm"
}

resource "docker_image" "mongo" {
  name = "mongo:7"
}

resource "docker_container" "mongo" {
  count    = data.coder_workspace.me.start_count
  image    = docker_image.mongo.image_id
  name     = "${local.name}-mongo"
  hostname = "mongo"
  # single-node replica set so change streams work like Atlas
  entrypoint = ["bash", "-c", <<-EOT
    mongod --replSet rs0 --bind_ip_all &
    until mongosh --quiet --eval 'db.runCommand({ping:1})' >/dev/null 2>&1; do sleep 1; done
    mongosh --quiet --eval 'try { rs.status() } catch (e) { rs.initiate({_id: "rs0", members: [{_id: 0, host: "localhost:27017"}]}) }'
    wait
  EOT
  ]
  networks_advanced {
    name    = docker_network.ws.name
    aliases = ["mongo"]
  }
  volumes {
    container_path = "/data/db"
    volume_name    = docker_volume.mongo.name
  }
  memory = 1024
}

resource "docker_container" "workspace" {
  count    = data.coder_workspace.me.start_count
  image    = docker_image.node.image_id
  name     = local.name
  hostname = data.coder_workspace.me.name
  user     = "node"
  entrypoint = ["sh", "-c", replace(coder_agent.main.init_script, "/localhost|127\\.0\\.0\\.1/", "host.docker.internal")]
  env = [
    "CODER_AGENT_TOKEN=${coder_agent.main.token}",
  ]
  host {
    host = "host.docker.internal"
    ip   = "host-gateway"
  }
  networks_advanced {
    name = docker_network.ws.name
  }
  volumes {
    container_path = "/home/node"
    volume_name    = docker_volume.home.name
  }
  cpu_shares = data.coder_parameter.cpu.value * 1024
  memory     = 4096

  labels {
    label = "coder.owner"
    value = data.coder_workspace_owner.me.name
  }
  labels {
    label = "coder.workspace_id"
    value = data.coder_workspace.me.id
  }
}

resource "coder_metadata" "info" {
  count       = data.coder_workspace.me.start_count
  resource_id = docker_container.workspace[0].id
  item {
    key   = "mode"
    value = data.coder_parameter.mode.value
  }
  item {
    key   = "database"
    value = "MongoDB 7, replica set rs0 (workspace-local)"
  }
  item {
    key   = "sponsor keys"
    value = data.coder_parameter.gemini_key.value == "" ? "none: all adapters on mocks" : "Gemini set"
  }
}
