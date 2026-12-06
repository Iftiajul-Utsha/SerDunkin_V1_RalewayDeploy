import { PanelShell } from './PanelShell'
import { EmptyState } from './ui'

/** Daily Digest: placeholder page until the digest feature is designed. */
export function DigestPanel({ onClose }: { onClose: () => void }) {
  return (
    <PanelShell title="Daily Digest" subtitle="Your day, summed up" onClose={onClose} className="panel-digest">
      <div className="digest-soon">
        <EmptyState title="Coming soon" icon="digest" />
      </div>
    </PanelShell>
  )
}
