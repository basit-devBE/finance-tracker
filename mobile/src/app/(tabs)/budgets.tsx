import { ComingSoon } from '@/components/ComingSoon';
import { Screen } from '@/components/Screen';

export default function BudgetsScreen() {
  return (
    <Screen title="Budgets">
      <ComingSoon
        mood="worried"
        message="Monthly budgets per category, and what’s left in each, will live here."
        phase="Arrives in Phase 5 · Home and budgets"
      />
    </Screen>
  );
}
