import React from 'react';
import { Badge } from '@/components/ui/badge';
import { Crown, Sparkles } from 'lucide-react';
import type { MemberEntitlements } from '@/utils/entitlements';
import { cn } from '@/lib/utils';

interface MemberBadgeProps {
  entitlements: Pick<MemberEntitlements, 'memberBadge' | 'isMember'>;
  className?: string;
  showIcon?: boolean;
}

const MemberBadge: React.FC<MemberBadgeProps> = ({ entitlements, className, showIcon = true }) => {
  if (!entitlements.isMember || entitlements.memberBadge === 'none') {
    return null;
  }

  const isVip = entitlements.memberBadge === 'vip';
  return (
    <Badge
      variant={isVip ? 'default' : 'secondary'}
      className={cn('gap-1 text-[10px] sm:text-xs font-medium', className)}
    >
      {showIcon && (isVip ? <Crown className="w-3 h-3" /> : <Sparkles className="w-3 h-3" />)}
      {isVip ? 'VIP 会员' : '基础会员'}
    </Badge>
  );
};

export default MemberBadge;