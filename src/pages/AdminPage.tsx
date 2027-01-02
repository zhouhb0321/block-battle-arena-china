import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ShieldAlert, LogIn } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import AdminPanel from '@/components/AdminPanel';

const AdminPage: React.FC = () => {
  const { user, loading, isAuthenticated, hasPermission } = useAuth();
  const navigate = useNavigate();

  if (loading) {
    return (
      <div className="min-h-screen bg-game-gradient-bg flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto" />
          <p className="text-sm text-muted-foreground">正在校验后台访问权限...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || user?.isGuest) {
    return (
      <div className="min-h-screen bg-game-gradient-bg flex items-center justify-center p-6">
        <Card className="max-w-md w-full">
          <CardContent className="pt-6 text-center space-y-4">
            <LogIn className="w-12 h-12 text-primary mx-auto" />
            <h1 className="text-xl font-semibold">需要管理员账号登录</h1>
            <p className="text-sm text-muted-foreground">
              请返回主站登录具备后台权限的账号后再访问 `/admin` 管理控制台。
            </p>
            <Button
              onClick={() => navigate('/', { state: { requireAuth: true, from: '/admin' } })}
              className="w-full"
            >
              返回首页登录
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!hasPermission('admin.access')) {
    return (
      <div className="min-h-screen bg-game-gradient-bg flex items-center justify-center p-6">
        <Card className="max-w-md w-full">
          <CardContent className="pt-6 text-center space-y-4">
            <ShieldAlert className="w-12 h-12 text-destructive mx-auto" />
            <h1 className="text-xl font-semibold">无权访问管理后台</h1>
            <p className="text-sm text-muted-foreground">
              当前账号（{user?.email}）未授予 `admin.access` 权限，请联系超级管理员分配角色。
            </p>
            <Button variant="outline" onClick={() => navigate('/')} className="w-full">
              <ArrowLeft className="w-4 h-4 mr-2" />
              返回游戏大厅
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-game-gradient-bg">
      <div className="border-b bg-background/85 backdrop-blur sticky top-0 z-30">
        <div className="container mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="sm" onClick={() => navigate('/')}>
              <ArrowLeft className="w-4 h-4 mr-1.5" />
              返回大厅
            </Button>
            <span className="text-sm font-semibold text-foreground">
              俄罗斯方块竞技场 · 商业化运营后台
            </span>
          </div>
          <div className="text-xs text-muted-foreground hidden sm:block">
            当前操作员：{user?.username || user?.email}
          </div>
        </div>
      </div>
      <main>
        <AdminPanel />
      </main>
    </div>
  );
};

export default AdminPage;
