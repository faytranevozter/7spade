import type { LoginStreakResponse } from '../api/loginProgress'
import { formatSignedSpades } from '../api/wallet'
import { Button } from './Button'
import { Modal } from './Modal'

export function DailyLoginRewardModal({ reward, onClose }: { reward: LoginStreakResponse; onClose: () => void }) {
  const credited = reward.spades_credited
  const showSpades = credited !== undefined && credited !== 0

  return (
    <Modal
      eyebrow="Daily reward"
      title="Daily reward earned"
      description={`Day ${reward.current_streak} streak reward`}
      onClose={onClose}
      footer={<Button onClick={onClose}>Continue</Button>}
    >
      <div className="rounded-spade-lg border border-spade-gold/30 bg-spade-gold/10 p-5 text-center">
        <p className="font-mono text-4xl font-semibold text-spade-gold-light">+{reward.xp_delta} XP</p>
        {showSpades ? (
          <p className="mt-2 font-mono text-xl text-spade-gold-light">♠ {formatSignedSpades(credited)} Spades</p>
        ) : null}
        <p className="mt-2 text-sm text-spade-gray-2">{reward.xp_after.toLocaleString()} total XP · Level {reward.level}</p>
      </div>
    </Modal>
  )
}
