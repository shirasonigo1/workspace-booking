import { budgetService, type BudgetDeps } from './service';

/** Module entry point (ADR-0008, ADR-0018). */
export function createBudgetModule(deps: BudgetDeps) {
  return { service: budgetService(deps) };
}
export { budgetRoutes } from './routes';
export type { BudgetService, BudgetOrg, Actor, ItemMove, Evaluation } from './service';
