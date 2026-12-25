import { AuthProvider, useAuth } from "./context/AuthContext";
import { LoginPage } from "./pages/LoginPage";
import { MainPage } from "./pages/MainPage";
import { SharedListPage } from "./pages/SharedListPage";

function AppShell() {
  const { user, loading } = useAuth();
  if (loading) return null;
  return user ? <MainPage /> : <LoginPage />;
}

function App() {
  // A shared-list link needs no account, so it never reaches the login flow.
  const shared = /^#list=([\w-]+)$/.exec(window.location.hash);
  if (shared) return <SharedListPage token={shared[1]} />;

  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

export default App;
