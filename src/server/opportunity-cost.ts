import type { Plan } from "@/server/schemas";

export interface OpportunityCostRow {
  plan: Plan;
  budgetDelta: number;
  prepDelta: number;
  isLowestCost: boolean;
  isShortestPrep: boolean;
  benefit: string;
  sacrifice: string;
}

export interface OpportunityCostResult {
  lowestBudget: number;
  shortestPrepHours: number;
  rows: OpportunityCostRow[];
}

export function calculateOpportunityCost(plans: Plan[]): OpportunityCostResult | null {
  if (plans.length === 0) return null;
  const lowestBudget = Math.min(...plans.map((plan) => plan.totalBudget));
  const shortestPrepHours = Math.min(...plans.map((plan) => plan.prepHours));
  return {
    lowestBudget,
    shortestPrepHours,
    rows: plans.map((plan) => ({
      plan,
      budgetDelta: Math.round((plan.totalBudget - lowestBudget) * 100) / 100,
      prepDelta: Math.round((plan.prepHours - shortestPrepHours) * 100) / 100,
      isLowestCost: plan.totalBudget === lowestBudget,
      isShortestPrep: plan.prepHours === shortestPrepHours,
      benefit: plan.opportunityCost.benefit,
      sacrifice: plan.opportunityCost.sacrifice,
    })),
  };
}
