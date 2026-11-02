#!/usr/bin/env bash

set -u

BASE_BRANCH="${BASE_BRANCH:-master}"
INCLUDE_WORKTREE="${INCLUDE_WORKTREE:-1}"
RUN_REMOTE_CI="${RUN_REMOTE_CI:-0}"
AUTO_PUSH_BRANCH="${AUTO_PUSH_BRANCH:-0}"
REMOTE_REPO="${REMOTE_REPO:-gll8209944/ei_robo_app}"
REMOTE_WORKFLOW_NAME="${REMOTE_WORKFLOW_NAME:-CI}"
WORKSPACE_ROOT="${WORKSPACE_ROOT:-$(pwd)}"
STAMP="$(date +%Y%m%d-%H%M%S)"
REPORT_DIR="${WORKSPACE_ROOT}/.ci-local-reports/${STAMP}"

mkdir -p "${REPORT_DIR}"

FAILED_STEP=""
FAILED_LOG=""
FAILED_CMD=""
LOCAL_RESULT="PASS"

git_safe() {
  git -c safe.directory="${WORKSPACE_ROOT}" "$@"
}

run_step() {
  local step="$1"
  local cmd="$2"
  local log_file="${REPORT_DIR}/${step}.log"

  echo ""
  echo "===== [${step}] START ====="
  echo "CMD: ${cmd}"
  echo "LOG: ${log_file}"
  echo ""

  set +e
  bash -lc "${cmd}" >"${log_file}" 2>&1
  local exit_code=$?
  set -e

  if [ "${exit_code}" -ne 0 ]; then
    FAILED_STEP="${step}"
    FAILED_LOG="${log_file}"
    FAILED_CMD="${cmd}"
    echo "===== [${step}] FAIL (exit ${exit_code}) ====="
    return "${exit_code}"
  fi

  echo "===== [${step}] PASS ====="
  return 0
}

extract_reason() {
  local log_file="$1"
  local extracted

  extracted="$(
    awk '
      /error|Error|ERROR|failed|FAILED|TS[0-9]{4}|ESLint|prettier|Exception/ {
        lines[++count] = $0
      }
      END {
        start = count - 20
        if (start < 1) start = 1
        for (i = start; i <= count; i++) {
          if (lines[i] != "") print lines[i]
        }
      }
    ' "${log_file}"
  )"

  if [ -z "${extracted}" ]; then
    tail -n 25 "${log_file}"
  else
    printf "%s\n" "${extracted}"
  fi
}

print_local_fail_and_exit() {
  local reason
  reason="$(extract_reason "${FAILED_LOG}")"
  echo "CI_GATE_RESULT=FAIL"
  echo "CI_GATE_LOCAL_RESULT=FAIL"
  echo "CI_GATE_FAILED_STEP=${FAILED_STEP}"
  echo "CI_GATE_FAILED_COMMAND=${FAILED_CMD}"
  echo "CI_GATE_LOG_FILE=${FAILED_LOG}"
  echo "CI_GATE_REASON_START"
  printf "%s\n" "${reason}"
  echo "CI_GATE_REASON_END"
  exit 1
}

run_remote_ci_check() {
  local branch current_sha run_id remote_status remote_conclusion remote_url failed_log_file bundled_log_file


  if ! command -v gh >/dev/null 2>&1; then
    echo "CI_GATE_RESULT=FAIL"
    echo "CI_GATE_LOCAL_RESULT=PASS"
    echo "CI_GATE_REMOTE_RESULT=FAIL"
    echo "CI_GATE_REASON=RUN_REMOTE_CI=1 但未检测到 gh 命令"
    exit 2
  fi

  if ! gh auth status >/dev/null 2>&1; then
    echo "CI_GATE_RESULT=FAIL"
    echo "CI_GATE_LOCAL_RESULT=PASS"
    echo "CI_GATE_REMOTE_RESULT=FAIL"
    echo "CI_GATE_REASON=RUN_REMOTE_CI=1 但 gh 未登录，请先执行 gh auth login"
    exit 2
  fi

  branch="$(git_safe rev-parse --abbrev-ref HEAD)"
  current_sha="$(git_safe rev-parse HEAD)"

  if [ "${AUTO_PUSH_BRANCH}" = "1" ]; then
    echo "Auto push current branch to origin/${branch}"
    git_safe push origin "${branch}"
  fi

  run_id="$(gh run list -R "${REMOTE_REPO}" --workflow "${REMOTE_WORKFLOW_NAME}" --branch "${branch}" --limit 20 --json databaseId,headSha,status --jq "[.[] | select(.headSha==\"${current_sha}\")][0].databaseId")"
  if [ -z "${run_id}" ] || [ "${run_id}" = "null" ]; then
    run_id="$(gh run list -R "${REMOTE_REPO}" --workflow "${REMOTE_WORKFLOW_NAME}" --branch "${branch}" --limit 1 --json databaseId --jq '.[0].databaseId')"
  fi

  if [ -z "${run_id}" ] || [ "${run_id}" = "null" ]; then
    echo "CI_GATE_RESULT=FAIL"
    echo "CI_GATE_LOCAL_RESULT=PASS"
    echo "CI_GATE_REMOTE_RESULT=FAIL"
    echo "CI_GATE_REASON=未找到远端 CI run，请先 push 当前分支后重试"
    exit 2
  fi

  echo "Watch remote run: ${run_id}"
  gh run watch "${run_id}" -R "${REMOTE_REPO}"

  remote_status="$(gh run view "${run_id}" -R "${REMOTE_REPO}" --json status --jq '.status')"
  remote_conclusion="$(gh run view "${run_id}" -R "${REMOTE_REPO}" --json conclusion --jq '.conclusion')"
  remote_url="$(gh run view "${run_id}" -R "${REMOTE_REPO}" --json url --jq '.url')"

  if [ "${remote_status}" = "completed" ] && [ "${remote_conclusion}" = "success" ]; then
    echo "CI_GATE_RESULT=PASS"
    echo "CI_GATE_LOCAL_RESULT=PASS"
    echo "CI_GATE_REMOTE_RESULT=PASS"
    echo "CI_GATE_REPORT_DIR=${REPORT_DIR}"
    echo "CI_GATE_REMOTE_RUN_ID=${run_id}"
    echo "CI_GATE_REMOTE_RUN_URL=${remote_url}"
    echo "CI_GATE_REASON=本地与远端 CI 均通过"
    return 0
  fi

  failed_log_file="${REPORT_DIR}/remote-ci-failed.log"
  set +e
  gh run view "${run_id}" -R "${REMOTE_REPO}" --log-failed >"${failed_log_file}" 2>&1
  set -e

  bundled_log_file=""
  if [ -x "${WORKSPACE_ROOT}/scripts/ci-fetch-failed-logs.sh" ]; then
    set +e
    bash "${WORKSPACE_ROOT}/scripts/ci-fetch-failed-logs.sh" "${run_id}" >"${REPORT_DIR}/remote-ci-fetch.log" 2>&1
    set -e
    bundled_log_file="$(awk '/ci-failed-logs-[0-9]{8}-[0-9]{6}\.txt/ {print $0}' "${REPORT_DIR}/remote-ci-fetch.log" | tail -n 1)"
  fi

  echo "CI_GATE_RESULT=FAIL"
  echo "CI_GATE_LOCAL_RESULT=PASS"
  echo "CI_GATE_REMOTE_RESULT=FAIL"
  echo "CI_GATE_REMOTE_RUN_ID=${run_id}"
  echo "CI_GATE_REMOTE_RUN_URL=${remote_url}"
  echo "CI_GATE_REMOTE_STATUS=${remote_status}"
  echo "CI_GATE_REMOTE_CONCLUSION=${remote_conclusion}"
  echo "CI_GATE_REMOTE_LOG_FILE=${failed_log_file}"
  if [ -n "${bundled_log_file}" ]; then
    echo "CI_GATE_REMOTE_BUNDLED_LOG=${bundled_log_file}"
  fi
  echo "CI_GATE_REASON_START"
  extract_reason "${failed_log_file}"
  echo "CI_GATE_REASON_END"
  exit 1
}

set -e

echo "Workspace: ${WORKSPACE_ROOT}"
echo "Report dir: ${REPORT_DIR}"
echo "Mode: RUN_REMOTE_CI=${RUN_REMOTE_CI}, AUTO_PUSH_BRANCH=${AUTO_PUSH_BRANCH}"

if [ ! -f "${WORKSPACE_ROOT}/scripts/lint-incremental.sh" ]; then
  echo "CI_GATE_RESULT=FAIL"
  echo "CI_GATE_REASON=missing scripts/lint-incremental.sh (请在仓库根目录运行)"
  exit 2
fi

if ! command -v make >/dev/null 2>&1; then
  echo "CI_GATE_RESULT=FAIL"
  echo "CI_GATE_REASON=missing make command"
  exit 2
fi

echo "Sync base branch: origin/${BASE_BRANCH}"
git_safe fetch "origin" "${BASE_BRANCH}" --depth=1 >/dev/null 2>&1 || true
BASE_SHA="$(git_safe merge-base HEAD "origin/${BASE_BRANCH}" 2>/dev/null || true)"

if [ -z "${BASE_SHA}" ]; then
  BASE_SHA="$(git_safe rev-parse HEAD~1 2>/dev/null || true)"
  if [ -z "${BASE_SHA}" ]; then
    echo "CI_GATE_RESULT=FAIL"
    echo "CI_GATE_REASON=无法计算 merge-base，且当前分支没有可用的 HEAD~1 基线"
    exit 2
  fi
  echo "WARN: 无法使用 origin/${BASE_BRANCH} 计算 merge-base，已降级使用 HEAD~1 作为 LINT_BASE_SHA"
fi

export LINT_BASE_SHA="${BASE_SHA}"
export LINT_INCLUDE_WORKTREE="${INCLUDE_WORKTREE}"

run_step "lint-incremental-frontend" "bash scripts/lint-incremental.sh frontend" || true
if [ -n "${FAILED_STEP}" ]; then
  LOCAL_RESULT="FAIL"
  print_local_fail_and_exit
fi

run_step "lint-incremental-backend" "bash scripts/lint-incremental.sh backend" || true
if [ -n "${FAILED_STEP}" ]; then
  LOCAL_RESULT="FAIL"
  print_local_fail_and_exit
fi

run_step "lint-all" "make lint" || true
if [ -n "${FAILED_STEP}" ]; then
  LOCAL_RESULT="FAIL"
  print_local_fail_and_exit
fi

run_step "test-coverage" "make test-coverage" || true
if [ -n "${FAILED_STEP}" ]; then
  LOCAL_RESULT="FAIL"
  print_local_fail_and_exit
fi

run_step "build" "make build" || true
if [ -n "${FAILED_STEP}" ]; then
  LOCAL_RESULT="FAIL"
  print_local_fail_and_exit
fi

if [ "${RUN_REMOTE_CI}" = "1" ]; then
  run_remote_ci_check
  exit 0
fi

echo ""
echo "CI_GATE_RESULT=PASS"
echo "CI_GATE_LOCAL_RESULT=PASS"
echo "CI_GATE_REPORT_DIR=${REPORT_DIR}"
echo "CI_GATE_REASON=本地门禁全部通过（incremental lint + lint + test-coverage + build）"
