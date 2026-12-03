import { useQuery, useQueryClient } from "@tanstack/react-query";
import { adminAuthApi, type AdminUser, type EffectivePermission } from "@/services/adminApi";

export function useAuth() {
  const queryClient = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "me"],
    queryFn: adminAuthApi.me,
    retry: false,
    staleTime: 60 * 1000,
  });

  const admin: AdminUser | null = data?.admin ?? null;
  const permissions: EffectivePermission[] = data?.permissions ?? [];

  const hasPermission = (code: string) =>
    permissions.some((p) => p.code === code && p.allowed);

  const logout = async () => {
    try {
      await adminAuthApi.logout();
    } finally {
      queryClient.clear();
      window.location.href = "/login";
    }
  };

  return {
    admin,
    permissions,
    isAuthenticated: Boolean(admin) && !error,
    isLoading,
    hasPermission,
    logout,
    refreshMe: () => queryClient.invalidateQueries({ queryKey: ["admin", "me"] }),
  };
}
