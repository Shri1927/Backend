import { useQuery } from "@tanstack/react-query";
import { adminAuthApi } from "@/services/adminApi";

export function useAuthSettings() {
  const query = useQuery({
    queryKey: ["admin", "auth-settings"],
    queryFn: adminAuthApi.settings,
    staleTime: 0,
  });
  return { ...query, mfaRequired: query.data?.mfaRequired ?? true };
}
