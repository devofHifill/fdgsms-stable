import { createContext, useContext } from "react";

// Kept apart from AuthProvider so AuthContext.jsx exports only a component,
// which is what lets Vite hot-reload it without a full page refresh.
export const AuthContext = createContext(null);

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider");
  }

  return context;
}
