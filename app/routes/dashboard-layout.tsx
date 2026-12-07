import { Fragment } from "react";
import { Outlet } from "react-router";
import Layout from "~/components/layout/Layout";
import { useWalletStore } from "~/providers/wallet-store-provider";

export default function DashboardLayout() {
  // Remount the page on an account switch, so no balance, position or open
  // form from the previous account survives.
  const accountEpoch = useWalletStore((state) => state.accountEpoch);
  return (
    <Layout showSidebar={true}>
      <Fragment key={accountEpoch}>
        <Outlet />
      </Fragment>
    </Layout>
  );
}
