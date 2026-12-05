import type { Db } from '../../platform/db';
import { policyService } from './service';
import { policyRoutes } from './routes';

export function createPolicyModule(db: Db) {
  const service = policyService(db);
  return { service, routes: policyRoutes(service) };
}

export type { PolicyService } from './service';
export { canBook, bookableScope, isEmptyScope, type BookableScope } from './access';
export {
  effectiveRules,
  evaluateRules,
  explainRules,
  formatMinor,
  itemPolicy,
  maxActiveRules,
  outcomeOf,
  requiredApprovals,
  specificity,
  type ApprovalRuleRow,
  type EffectiveRules,
  type Outcome,
  type PolicyExplanation,
  type RuleRow,
  type RuleTarget,
} from './rules';
export { localParts } from './localTime';
