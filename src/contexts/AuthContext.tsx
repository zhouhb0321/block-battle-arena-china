import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { toast } from 'sonner';
import { supabase, supabaseUrl } from '@/integrations/supabase/client';
import { debugLog } from '@/utils/debugLogger';
import { isNetworkError, getNetworkErrorMessage, withNetworkRetry } from '@/utils/networkUtils';
import {
  formatBanMessage,
  hasRequiredPermission,
  isAccountCurrentlyBanned,
  type AdminPermission,
} from '@/utils/commercialOps';
import {
  deriveMemberEntitlements,
  type MemberEntitlements,
  type PlanEntitlementsPayload,
} from '@/utils/entitlements';

// Derive the project id from the configured URL instead of hard-coding it.
const supabaseProjectId = (() => {
  try {
    return new URL(supabaseUrl).hostname.split('.')[0];
  } catch {
    return '';
  }
})();

export interface ExtendedUser extends User {
  isAdmin?: boolean;
  isGuest?: boolean;
  username?: string;
  roles?: string[];
  permissions?: string[];
  user_type?: string;
  account_status?: string;
  banned_until?: string | null;
  ban_reason?: string | null;
}

export interface SubscriptionStatus {
  subscribed: boolean;
  status?: string;
  plan_code?: string | null;
  source?: string | null;
  subscription_tier: string | null;
  subscription_end: string | null;
  cancel_at_period_end?: boolean;
}

const EMPTY_SUBSCRIPTION: SubscriptionStatus = {
  subscribed: false,
  status: 'inactive',
  plan_code: null,
  source: null,
  subscription_tier: null,
  subscription_end: null,
  cancel_at_period_end: false,
};

interface AuthContextType {
  user: ExtendedUser | null;
  session: Session | null;
  loading: boolean;
  isAuthenticated: boolean;
  subscription: SubscriptionStatus;
  entitlements: MemberEntitlements;
  permissions: string[];
  hasPermission: (permission: AdminPermission | string) => boolean;
  banNotice: string | null;
  clearBanNotice: () => void;
  checkSubscription: (options?: { syncWithStripe?: boolean }) => Promise<void>;
  resendVerificationEmail: (email?: string) => Promise<{ error: Error | null }>;
  login: (email: string, password: string) => Promise<{ error: any }>;
  register: (email: string, password: string, username?: string) => Promise<{ error: any }>;
  signUp: (email: string, password: string) => Promise<{ error: any }>;
  signIn: (email: string, password: string) => Promise<{ error: any }>;
  signOut: (skipGameCheck?: boolean) => Promise<void>;
  loginAsGuest: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error: any }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<ExtendedUser | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [subscription, setSubscription] = useState<SubscriptionStatus>(EMPTY_SUBSCRIPTION);
  const [planEntitlements, setPlanEntitlements] = useState<PlanEntitlementsPayload | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [banNotice, setBanNotice] = useState<string | null>(null);

  const entitlements = useMemo<MemberEntitlements>(
    () => deriveMemberEntitlements(subscription, planEntitlements),
    [subscription, planEntitlements],
  );

  // Sync plan-specific entitlements JSON when user holds a plan_code.
  useEffect(() => {
    let active = true;
    const planCode = subscription.plan_code;
    if (!subscription.subscribed || !planCode) {
      setPlanEntitlements(null);
      return;
    }
    void supabase
      .from('membership_plans')
      .select('entitlements')
      .eq('code', planCode)
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return;
        if (data?.entitlements && typeof data.entitlements === 'object') {
          setPlanEntitlements(data.entitlements as PlanEntitlementsPayload);
        } else {
          setPlanEntitlements(null);
        }
      });
    return () => {
      active = false;
    };
  }, [subscription.subscribed, subscription.plan_code]);

  const clearBanNotice = useCallback(() => setBanNotice(null), []);

  const hasPermission = useCallback(
    (permission: AdminPermission | string) => {
      if (!user || user.isGuest) return false;
      return hasRequiredPermission(permissions, user.roles ?? [], permission);
    },
    [permissions, user],
  );

  // Load authoritative subscription status from DB (fast, zero Stripe polling),
  // or optionally trigger Stripe reconciliation via Edge Function (e.g. after payment return or manual refresh).
  const loadSubscriptionFromDb = useCallback(async (userId: string) => {
    try {
      const { data, error } = await supabase.rpc('get_user_subscription_status', {
        check_user_id: userId,
      });
      if (error) throw error;
      if (data && typeof data === 'object') {
        const sub = data as Record<string, unknown>;
        setSubscription({
          subscribed: Boolean(sub.subscribed),
          status: typeof sub.status === 'string' ? sub.status : 'inactive',
          plan_code: typeof sub.plan_code === 'string' ? sub.plan_code : null,
          source: typeof sub.source === 'string' ? sub.source : null,
          subscription_tier:
            typeof sub.subscription_tier === 'string' ? sub.subscription_tier : null,
          subscription_end:
            typeof sub.subscription_end === 'string' ? sub.subscription_end : null,
          cancel_at_period_end: Boolean(sub.cancel_at_period_end),
        });
      }
    } catch (err) {
      console.warn('[AUTH] loadSubscriptionFromDb failed:', err);
    }
  }, []);

  const checkSubscription = useCallback(
    async (options?: { syncWithStripe?: boolean }) => {
      if (!user || user.isGuest) {
        setSubscription(EMPTY_SUBSCRIPTION);
        return;
      }

      if (options?.syncWithStripe === false) {
        await loadSubscriptionFromDb(user.id);
        return;
      }

      try {
        const { data, error } = await supabase.functions.invoke('check-subscription');
        if (error) throw error;
        if (data) {
          setSubscription({
            subscribed: Boolean(data.subscribed),
            status: data.status || (data.subscribed ? 'active' : 'inactive'),
            plan_code: data.plan_code ?? null,
            source: data.source ?? null,
            subscription_tier: data.subscription_tier || null,
            subscription_end: data.subscription_end || null,
            cancel_at_period_end: Boolean(data.cancel_at_period_end),
          });
        }
      } catch (err) {
        console.warn('[AUTH] check-subscription failed, falling back to DB:', err);
        await loadSubscriptionFromDb(user.id);
      }
    },
    [loadSubscriptionFromDb, user],
  );

  // Clear stale Supabase auth cache entries from other projects.
  useEffect(() => {
    try {
      const storageTypes = [localStorage, sessionStorage];
      storageTypes.forEach((storage) => {
        const keys = Object.keys(storage);
        keys.forEach((key) => {
          if (key.includes('supabase') && supabaseProjectId && !key.includes(supabaseProjectId)) {
            storage.removeItem(key);
            console.log(`[AUTH] 清除损坏的缓存项: ${key}`);
          }
        });
      });
    } catch (error) {
      console.warn('[AUTH] 清除缓存时出错:', error);
    }
  }, []);

  const logSecurityEvent = useCallback((eventType: string, eventData: Record<string, unknown>) => {
    // Client-side diagnostics only; authoritative security_events writes happen server-side via service_role.
    debugLog.auth(`[security:${eventType}]`, eventData);
  }, []);

  const forceSignOutBannedUser = useCallback(async (message: string) => {
    setBanNotice(message);
    toast.error(message, { duration: 8000 });
    try {
      await supabase.auth.signOut();
    } catch {
      // ignore signOut errors during forced logout
    }
    localStorage.removeItem('guest_user');
    setUser(null);
    setSession(null);
    setSubscription(EMPTY_SUBSCRIPTION);
    setPlanEntitlements(null);
    setPermissions([]);
  }, []);

  const fetchUserProfile = useCallback(
    async (authUser: User): Promise<{ extendedUser: ExtendedUser | null; perms: string[] }> => {
      try {
        debugLog.auth('开始获取用户档案', { userId: authUser.id, email: authUser.email });

        const [profileResult, rolesResult, permsResult] = await Promise.all([
          supabase
            .from('user_profiles')
            .select(
              'username, user_type, email, account_status, banned_until, ban_reason, subscription_tier',
            )
            .eq('id', authUser.id)
            .maybeSingle(),
          supabase.from('user_roles').select('role').eq('user_id', authUser.id),
          supabase.rpc('get_my_permissions'),
        ]);

        const profile = profileResult.data;
        if (
          profile &&
          isAccountCurrentlyBanned(profile.account_status, profile.banned_until)
        ) {
          const message = formatBanMessage(
            profile.account_status,
            profile.ban_reason,
            profile.banned_until,
          );
          await logSecurityEvent('banned_user_blocked', {
            user_id: authUser.id,
            email: authUser.email,
            account_status: profile.account_status,
            banned_until: profile.banned_until,
          });
          await forceSignOutBannedUser(message);
          return { extendedUser: null, perms: [] };
        }

        const roles = rolesResult.data?.map((r) => r.role) || [];
        const perms = Array.isArray(permsResult.data)
          ? permsResult.data.filter((p): p is string => typeof p === 'string')
          : [];
        const isAdmin = roles.includes('admin');
        const isGuest =
          authUser.email?.includes('@guest.local') ||
          (authUser.email?.includes('@example.com') && authUser.email?.startsWith('guest_')) ||
          false;
        let username = authUser.email?.split('@')[0] || 'User';

        if (profile?.username) {
          username = profile.username;
        } else if (isGuest) {
          username = `Guest_${Date.now().toString().slice(-6)}`;
        }

        // Best-effort last_seen_at heartbeat on login/session restore.
        if (profile && !isGuest) {
          void supabase
            .from('user_profiles')
            .update({ last_seen_at: new Date().toISOString() })
            .eq('id', authUser.id);
        }

        await logSecurityEvent('user_login', {
          user_id: authUser.id,
          email: authUser.email,
          roles,
          timestamp: new Date().toISOString(),
        });

        const extendedUser: ExtendedUser = {
          ...authUser,
          isAdmin,
          isGuest,
          username,
          roles,
          permissions: perms,
          user_type: profile?.user_type || 'regular',
          account_status: profile?.account_status || 'active',
          banned_until: profile?.banned_until ?? null,
          ban_reason: profile?.ban_reason ?? null,
        };

        return { extendedUser, perms };
      } catch (error) {
        debugLog.error('获取用户档案时发生错误', error);
        const isGuest =
          authUser.email?.includes('@guest.local') ||
          (authUser.email?.includes('@example.com') && authUser.email?.startsWith('guest_')) ||
          false;

        return {
          extendedUser: {
            ...authUser,
            isAdmin: false,
            isGuest,
            username: isGuest
              ? `Guest_${Date.now().toString().slice(-6)}`
              : authUser.email?.split('@')[0] || 'User',
            roles: [],
            permissions: [],
            user_type: 'regular',
            account_status: 'active',
          } as ExtendedUser,
          perms: [],
        };
      }
    },
    [forceSignOutBannedUser],
  );

  useEffect(() => {
    debugLog.auth('初始化认证状态...');

    const hydrateSessionUser = (activeSession: Session) => {
      setTimeout(() => {
        fetchUserProfile(activeSession.user)
          .then(({ extendedUser, perms }) => {
            if (!extendedUser) {
              return;
            }
            setUser(extendedUser);
            setPermissions(perms);
            if (!extendedUser.isGuest) {
              void loadSubscriptionFromDb(extendedUser.id);
            } else {
              setSubscription(EMPTY_SUBSCRIPTION);
            }
            window.dispatchEvent(
              new CustomEvent('userSettingsReload', {
                detail: { userId: extendedUser.id, isGuest: extendedUser.isGuest },
              }),
            );
          })
          .catch((profileError) => {
            debugLog.error('设置用户信息失败', profileError);
            const fallbackUser: ExtendedUser = {
              ...activeSession.user,
              isAdmin: false,
              isGuest:
                activeSession.user.email?.includes('@guest.local') ||
                activeSession.user.email?.includes('@local.guest') ||
                false,
              username: activeSession.user.email?.split('@')[0] || 'User',
              roles: [],
              permissions: [],
              user_type: 'regular',
              account_status: 'active',
            };
            setUser(fallbackUser);
            setPermissions([]);
          });
      }, 0);
    };

    const {
      data: { subscription: authSubscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      debugLog.auth('认证状态变化', { event, hasSession: !!nextSession });
      setSession(nextSession);

      if (nextSession?.user) {
        hydrateSessionUser(nextSession);
      } else {
        setUser(null);
        setPermissions([]);
        setSubscription(EMPTY_SUBSCRIPTION);
        debugLog.auth('用户已注销');
      }

      setTimeout(() => setLoading(false), 100);
    });

    supabase.auth
      .getSession()
      .then(({ data: { session: initialSession }, error }) => {
        if (error) {
          debugLog.error('获取会话失败', error);
          setLoading(false);
        } else if (initialSession) {
          debugLog.auth('发现现有会话', { userId: initialSession.user.id });
          setSession(initialSession);
          hydrateSessionUser(initialSession);
          setLoading(false);
        } else {
          const stored = localStorage.getItem('guest_user');
          if (stored) {
            try {
              const guestUser = JSON.parse(stored) as ExtendedUser;
              if (guestUser?.id && guestUser?.isGuest) {
                const guestSession = {
                  access_token: `local_guest_token_${guestUser.id}`,
                  refresh_token: `local_guest_refresh_${guestUser.id}`,
                  expires_in: 3600,
                  token_type: 'bearer',
                  user: guestUser,
                };
                setUser(guestUser);
                setSession(guestSession as unknown as Session);
                setPermissions([]);
                setSubscription(EMPTY_SUBSCRIPTION);
              }
            } catch (e) {
              debugLog.error('恢复访客会话失败', e);
              localStorage.removeItem('guest_user');
            }
          }
          setLoading(false);
        }
      })
      .catch((error) => {
        debugLog.error('获取会话失败', error);
        setLoading(false);
      });

    return () => authSubscription.unsubscribe();
  }, [fetchUserProfile, loadSubscriptionFromDb]);

  const login = async (email: string, password: string) => {
    try {
      setBanNotice(null);
      localStorage.removeItem('guest_user');
      await supabase.auth.signOut();

      const { data, error } = await withNetworkRetry(() =>
        supabase.auth.signInWithPassword({ email, password }),
      );

      if (error) {
        debugLog.auth('登录失败', error);
        await logSecurityEvent('login_failed', {
          email,
          error: error.message,
          timestamp: new Date().toISOString(),
        });
        return { error };
      }

      if (data.user) {
        const { data: profile } = await supabase
          .from('user_profiles')
          .select('account_status, banned_until, ban_reason')
          .eq('id', data.user.id)
          .maybeSingle();

        if (
          profile &&
          isAccountCurrentlyBanned(profile.account_status, profile.banned_until)
        ) {
          const message = formatBanMessage(
            profile.account_status,
            profile.ban_reason,
            profile.banned_until,
          );
          await forceSignOutBannedUser(message);
          return { error: new Error(message) };
        }
      }

      debugLog.auth('登录成功', { user: data.user?.email });
      return { error: null };
    } catch (error) {
      debugLog.error('登录过程中发生错误', error);
      const errorMessage = isNetworkError(error) ? getNetworkErrorMessage(error) : '登录失败';
      await logSecurityEvent('login_error', {
        email,
        error: errorMessage,
        timestamp: new Date().toISOString(),
      });
      return { error };
    }
  };

  const register = async (email: string, password: string, username?: string) => {
    try {
      const { data, error } = await withNetworkRetry(() =>
        supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              username: username || email.split('@')[0],
            },
          },
        }),
      );

      if (error) {
        debugLog.auth('注册失败', error);
        return { error };
      }

      if (data.user) {
        const { error: profileError } = await supabase.from('user_profiles').insert({
          id: data.user.id,
          email: data.user.email,
          username: username || data.user.email?.split('@')[0] || 'User',
          user_type: 'regular',
        });

        if (profileError) {
          debugLog.error('创建用户档案失败', profileError);
        }
      }

      return { error: null };
    } catch (error) {
      debugLog.error('注册过程中发生错误', error);
      const errorMessage = isNetworkError(error) ? getNetworkErrorMessage(error) : '注册失败';
      return { error: new Error(errorMessage) };
    }
  };

  const resendVerificationEmail = async (email?: string): Promise<{ error: Error | null }> => {
    const targetEmail = (email || user?.email || '').trim();
    if (!targetEmail) {
      return { error: new Error('未找到可用于验证的邮箱地址') };
    }
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: targetEmail,
        options: {
          emailRedirectTo: `${window.location.origin}/`,
        },
      });
      if (error) return { error };
      return { error: null };
    } catch (err) {
      return { error: err instanceof Error ? err : new Error('发送验证邮件失败') };
    }
  };

  const signUp = async (email: string, password: string) => register(email, password);
  const signIn = async (email: string, password: string) => login(email, password);

  const signOut = async (skipGameCheck = false) => {
    try {
      debugLog.auth('用户注销', { skipGameCheck });

      await supabase.auth.signOut();
      localStorage.removeItem('guest_user');

      const storageTypes = [localStorage, sessionStorage];
      storageTypes.forEach((storage) => {
        const keys = Object.keys(storage);
        keys.forEach((key) => {
          if (key.includes('supabase')) {
            storage.removeItem(key);
          }
        });
      });

      setUser(null);
      setSession(null);
      setSubscription(EMPTY_SUBSCRIPTION);
      setPlanEntitlements(null);
      setPermissions([]);

      await logSecurityEvent('user_logout', {
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      debugLog.error('注销过程中发生错误', error);
    }
  };

  const loginAsGuest = async () => {
    try {
      let guestUser: ExtendedUser | null = null;
      const stored = localStorage.getItem('guest_user');
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          if (parsed?.id && parsed?.username) {
            guestUser = parsed as ExtendedUser;
          }
        } catch {
          // ignore
        }
      }

      if (!guestUser) {
        const num = Math.floor(Math.random() * 100000).toString().padStart(5, '0');
        const guestId = `guest_${Date.now()}_${num}`;
        const guestUsername = `Guest-${num}`;
        guestUser = {
          id: guestId,
          aud: 'local',
          role: 'authenticated',
          email: `${guestId}@local.guest`,
          user_metadata: { username: guestUsername },
          identities: [],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          last_sign_in_at: new Date().toISOString(),
          app_metadata: {},
          isGuest: true,
          username: guestUsername,
          roles: [],
          permissions: [],
          user_type: 'guest',
        } as ExtendedUser;
        localStorage.setItem('guest_user', JSON.stringify(guestUser));
      }

      const guestSession = {
        access_token: `local_guest_token_${guestUser.id}`,
        refresh_token: `local_guest_refresh_${guestUser.id}`,
        expires_in: 3600,
        token_type: 'bearer',
        user: guestUser,
      };

      setUser(guestUser);
      setSession(guestSession as unknown as Session);
      setPermissions([]);
      setSubscription(EMPTY_SUBSCRIPTION);
      setPlanEntitlements(null);
    } catch (error) {
      debugLog.error('访客登录过程中发生错误', error);
      throw error;
    }
  };

  const resetPassword = async (email: string) => {
    const redirectUrl = `${window.location.origin}/reset-password`;
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: redirectUrl,
    });
    return { error };
  };

  const value: AuthContextType = {
    user,
    session,
    loading,
    isAuthenticated: !!user,
    subscription,
    entitlements,
    permissions,
    hasPermission,
    banNotice,
    clearBanNotice,
    checkSubscription,
    resendVerificationEmail,
    login,
    register,
    signUp,
    signIn,
    signOut,
    loginAsGuest,
    resetPassword,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
