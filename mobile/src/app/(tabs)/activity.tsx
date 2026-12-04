import { ComingSoon } from '@/components/ComingSoon';
import { Screen } from '@/components/Screen';

export default function ActivityScreen() {
  return (
    <Screen title="Activity">
      <ComingSoon
        message="Every expense, income and transfer will be listed here, grouped by day."
        phase="Arrives in Phase 4 · Manual transactions"
      />
    </Screen>
  );
}
