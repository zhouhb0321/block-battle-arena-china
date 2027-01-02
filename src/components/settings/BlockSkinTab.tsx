
import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { BLOCK_SKINS, getCurrentSkin } from '@/utils/blockSkins';
import type { UserSettings } from '@/hooks/useUserSettings';
import { useAuth } from '@/contexts/AuthContext';
import { isMemberExclusiveSkin, isSkinUnlocked } from '@/utils/entitlements';
import { Lock, Sparkles } from 'lucide-react';
import SubscriptionPlans from '@/components/SubscriptionPlans';

interface BlockSkinTabProps {
  settings: UserSettings;
  onSettingChange: (key: keyof UserSettings, value: any) => void;
}

const BlockSkinTab: React.FC<BlockSkinTabProps> = ({
  settings,
  onSettingChange
}) => {
  const { entitlements } = useAuth();
  const [showUpgrade, setShowUpgrade] = useState(false);
  const currentSkin = getCurrentSkin(settings.blockSkin || 'wood');

  const handleSkinChange = (skinId: string) => {
    if (!isSkinUnlocked(skinId, entitlements)) {
      setShowUpgrade(true);
      return;
    }
    onSettingChange('blockSkin', skinId);
  };

  return (
    <div className="space-y-6">
      {showUpgrade && <SubscriptionPlans onClose={() => setShowUpgrade(false)} />}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2">
            <span>方块皮肤选择</span>
            {entitlements.isMember && (
              <Badge variant="secondary" className="font-normal gap-1">
                <Sparkles className="w-3 h-3" />
                会员已解锁专属皮肤
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            选择您喜欢的方块视觉效果。基础皮肤人人可用，带「会员」标记的为订阅专属。
          </p>
          
          <div className="grid grid-cols-1 gap-4">
            {BLOCK_SKINS.map((skin) => {
              const locked = !isSkinUnlocked(skin.id, entitlements);
              const exclusive = isMemberExclusiveSkin(skin.id);
              return (
              <div
                key={skin.id}
                className={`p-4 border rounded-lg transition-all ${
                  locked
                    ? 'border-border/60 opacity-90 hover:border-primary/40'
                    : 'cursor-pointer hover:border-primary/50'
                } ${
                  currentSkin.id === skin.id
                    ? 'border-primary bg-primary/5'
                    : 'border-border'
                }`}
                onClick={() => handleSkinChange(skin.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSkinChange(skin.id);
                  }
                }}
                role="button"
                tabIndex={0}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex-1">
                    <SkinTitleRow skin={skin} exclusive={exclusive} locked={locked} />
                    <p className="text-sm text-muted-foreground mt-1">{skin.description}</p>
                    {locked && (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto p-0 mt-2 text-primary"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowUpgrade(true);
                        }}
                      >
                        开通会员解锁
                      </Button>
                    )}
                  </div>
                  
                  <div className="flex gap-2 ml-4 shrink-0">
                    {['#00f0f0', '#f0f000', '#a000f0', '#00f000'].map((color, index) => (
                      <div
                        key={index}
                        className="w-8 h-8 border border-gray-300 rounded relative"
                        style={skin.getBlockStyle(color, false)}
                      >
                        {locked && index === 0 && (
                          <Lock className="w-3 h-3 absolute inset-0 m-auto text-foreground/80" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                
                {currentSkin.id === skin.id && !locked && (
                  <div className="mt-3 pt-3 border-t border-primary/20">
                    <div className="flex items-center gap-2 text-sm text-primary">
                      <div className="w-2 h-2 rounded-full bg-primary"></div>
                      当前选中
                    </div>
                  </div>
                )}
              </div>
            );
            })}
          </div>
          
          <div className="mt-6 p-4 bg-muted/50 rounded-lg">
            <h5 className="font-medium text-foreground mb-2">当前皮肤：{currentSkin.name}</h5>
            <p className="text-sm text-muted-foreground">
              {currentSkin.description}
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

function SkinTitleRow({
  skin,
  exclusive,
  locked,
}: {
  skin: { name: string };
  exclusive: boolean;
  locked: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h4 className="font-medium text-foreground">{skin.name}</h4>
      {exclusive && (
        <Badge variant="outline" className="text-[10px]">
          会员专属
        </Badge>
      )}
      {locked && (
        <Badge variant="secondary" className="text-[10px] gap-0.5">
          <Lock className="w-2.5 h-2.5" />
          未解锁
        </Badge>
      )}
    </div>
  );
}

export default BlockSkinTab;