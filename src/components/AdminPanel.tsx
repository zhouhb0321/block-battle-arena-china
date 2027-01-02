import React, { useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import {
  Users,
  DollarSign,
  Megaphone,
  Activity,
  AlertCircle,
  FolderOpen,
  Shield,
  GamepadIcon,
  MessageSquare,
} from 'lucide-react';
import { APP_ROLE_LABELS, type AppRole } from '@/utils/commercialOps';
import AdminResourceManager from './AdminResourceManager';
import UserManagementTable from './admin/UserManagementTable';
import RevenueManagement from './admin/RevenueManagement';
import LogManagement from '../LogManagement';
import GameRecordManagement from './GameRecordManagement';
import AdvertisingManagementPro from './admin/AdvertisingManagementPro';
import SecurityDashboard from './SecurityDashboard';
import FeedbackPanel from './admin/FeedbackPanel';

interface AdminTabDef {
  id: string;
  label: string;
  icon: React.ReactNode;
}

const AdminPanel: React.FC = () => {
  const { user, hasPermission } = useAuth();
  const { t } = useLanguage();

  const canAccessAdmin = hasPermission('admin.access');
  const canReadUsers = hasPermission('users.read');
  const canReadBilling = hasPermission('billing.read');
  const canReadAds = hasPermission('ads.read');
  const canReadAudit = hasPermission('audit.read');
  const isSuperAdmin = Boolean(user?.roles?.includes('admin'));

  const availableTabs = useMemo<AdminTabDef[]>(() => {
    const tabs: AdminTabDef[] = [];
    if (canReadUsers) {
      tabs.push({
        id: 'users',
        label: '用户与权限',
        icon: <Users className="w-4 h-4" />,
      });
    }
    if (canReadBilling) {
      tabs.push({
        id: 'revenue',
        label: '财务与套餐',
        icon: <DollarSign className="w-4 h-4" />,
      });
    }
    if (canReadAds) {
      // Phase 4 integration point: mount AdvertiserManagement tab (permission: ads.read / ads.manage / ads.settlements) right here.
      tabs.push({
        id: 'ads',
        label: '广告管理',
        icon: <Megaphone className="w-4 h-4" />,
      });
    }
    if (canReadAudit) {
      tabs.push({
        id: 'security',
        label: '安全与风控',
        icon: <Shield className="w-4 h-4" />,
      });
      tabs.push({
        id: 'logs',
        label: '系统日志',
        icon: <Activity className="w-4 h-4" />,
      });
    }
    if (canReadUsers) {
      tabs.push({
        id: 'games',
        label: '对局记录',
        icon: <GamepadIcon className="w-4 h-4" />,
      });
      tabs.push({
        id: 'feedback',
        label: '用户反馈',
        icon: <MessageSquare className="w-4 h-4" />,
      });
    }
    if (isSuperAdmin) {
      tabs.push({
        id: 'resources',
        label: '资源管理',
        icon: <FolderOpen className="w-4 h-4" />,
      });
    }
    return tabs;
  }, [canReadUsers, canReadBilling, canReadAds, canReadAudit, isSuperAdmin]);

  const [activeTab, setActiveTab] = useState<string>('');
  const currentTab = availableTabs.some((tab) => tab.id === activeTab)
    ? activeTab
    : availableTabs[0]?.id ?? '';

  if (!canAccessAdmin) {
    return (
      <div className="container mx-auto p-6">
        <Card>
          <CardContent className="pt-6 text-center">
            <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
            <h2 className="text-xl font-semibold mb-2">{t('accessDenied') || '无权限访问'}</h2>
            <p className="text-muted-foreground">
              {t('adminAccessRequired') || '当前账号未分配后台管理权限'}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const displayRoles = (user?.roles ?? []).filter((r) => r !== 'user');

  return (
    <div className="container mx-auto p-4 sm:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold">运营管理后台</h1>
          <p className="text-sm text-muted-foreground mt-1">
            基于角色的细粒度访问控制（RBAC），仅展示当前账号获授权的运营模块
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {displayRoles.map((role) => (
            <Badge
              key={role}
              variant={role === 'admin' ? 'destructive' : 'secondary'}
              className="text-xs"
            >
              {APP_ROLE_LABELS[role as AppRole] ?? role}
            </Badge>
          ))}
        </div>
      </div>

      {availableTabs.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            当前角色仅有基础后台访问权，尚未分配具体功能模块权限。
          </CardContent>
        </Card>
      ) : (
        <Tabs value={currentTab} onValueChange={setActiveTab} className="space-y-4">
          <TabsList className="flex flex-wrap h-auto gap-1 justify-start">
            {availableTabs.map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id} className="flex items-center gap-1.5">
                {tab.icon}
                <span>{tab.label}</span>
              </TabsTrigger>
            ))}
          </TabsList>

          {canReadUsers && (
            <TabsContent value="users" className="space-y-4">
              <UserManagementTable />
            </TabsContent>
          )}

          {canReadBilling && (
            <TabsContent value="revenue" className="space-y-4">
              <RevenueManagement />
            </TabsContent>
          )}

          {canReadAds && (
            <>
              {/* Phase 4 integration point: <TabsContent value="advertisers"><AdvertiserManagement /></TabsContent> */}
              <TabsContent value="ads" className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Megaphone className="w-5 h-5" />
                      广告管理
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <AdvertisingManagementPro />
                  </CardContent>
                </Card>
              </TabsContent>
            </>
          )}

          {canReadAudit && (
            <>
              <TabsContent value="security" className="space-y-4">
                <SecurityDashboard />
              </TabsContent>
              <TabsContent value="logs" className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Activity className="w-5 h-5" />
                      系统日志
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <LogManagement />
                  </CardContent>
                </Card>
              </TabsContent>
            </>
          )}

          {canReadUsers && (
            <>
              <TabsContent value="games" className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle>对局记录管理</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <GameRecordManagement />
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="feedback" className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle>用户反馈管理</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <FeedbackPanel />
                  </CardContent>
                </Card>
              </TabsContent>
            </>
          )}

          {isSuperAdmin && (
            <TabsContent value="resources" className="space-y-4">
              <AdminResourceManager />
            </TabsContent>
          )}
        </Tabs>
      )}
    </div>
  );
};

export default AdminPanel;
