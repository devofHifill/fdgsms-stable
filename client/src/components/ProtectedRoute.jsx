import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import TimezoneProvider from "../context/TimezoneProvider";

export default function ProtectedRoute({ children }) {
  const { isAuthenticated } = useAuth();

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // Wraps the page, not just AppLayout: each page renders its own <AppLayout>,
  // so a provider inside the layout would be out of reach of the page body
  // where most times are formatted.
  return <TimezoneProvider>{children}</TimezoneProvider>;
}
