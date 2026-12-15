const validationCodes = new Set([
  'PORTABLE_AGENT_OUTCOME_SHAPE_INVALID',
  'PORTABLE_AGENT_OUTCOME_CONTROL_SET_MISMATCH',
  'PORTABLE_AGENT_OUTCOME_CONTRACT_MISMATCH',
  'PORTABLE_AGENT_OUTCOME_INVARIANT_VIOLATION',
  'PORTABLE_AGENT_OUTCOME_LINEAGE_INVALID',
  'GROUP_STAGE_EXIT_CONFIRMATION_REQUIRED',
  'GROUP_STAGE_EXIT_VERDICT_INVALID',
  'GROUP_STAGE_EXIT_PASS_CONTRADICTION',
  'GROUP_STAGE_EXIT_BLOCKED_EVIDENCE_REQUIRED',
  'GROUP_STAGE_EXIT_BUSINESS_SCOPE_INVALID',
  'GROUP_DELEGATION_SOURCE_TURN_INVALID',
  'GROUP_DELEGATION_SOURCE_TOOL_INVALID',
  'GROUP_DELEGATION_SOURCE_BINDING_MISMATCH',
])
export type ToolOutcome = 'success' | 'validation' | 'failure' | 'unknown'
export function businessError(output: unknown) {
  if (typeof output === 'string' && output.length <= 65536) {
    try { output = JSON.parse(output) } catch { return }
  }
  if (!output || typeof output !== 'object' || !('status' in output) ||
      output.status !== 'error' || !('error' in output)) return
  const error = output.error
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' &&
      'message' in error && typeof error.message === 'string')
    return validationCodes.has(error.code) ? 'validation' : 'failure'
}
