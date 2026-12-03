import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "/api/v1",
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use((config) => {
  const csrfToken = document.cookie
    .split("; ")
    .find((row) => row.startsWith("sg_admin_csrf="))
    ?.split("=")[1];

  if (csrfToken) {
    config.headers["X-CSRF-Token"] = decodeURIComponent(csrfToken);
  }

  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const publicPaths = ["/login", "/accept-invitation", "/forgot-password"];
    const onPublicPage = publicPaths.some((p) =>
      window.location.pathname.startsWith(p)
    );

    if (error.response?.status === 401 && !onPublicPage) {
      window.location.href = "/login";
    }

    const message =
      error.response?.data?.error?.message ||
      error.response?.data?.message ||
      error.message ||
      "An unexpected error occurred";

    return Promise.reject(new Error(message));
  }
);

export default api;
