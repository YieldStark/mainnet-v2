import { Fragment } from "react";
import { Outlet } from "react-router";
import { useAccount } from "wagmi";
import Layout from "~/components/layout/Layout";
import BaseProvider from "~/providers/base-provider";

function BasePages() {
  // Remount on an account switch, so nothing from the old account survives.
  const { address } = useAccount();
  return (
    <Layout showSidebar={true}>
      <Fragment key={address ?? "none"}>
        <Outlet />
      </Fragment>
    </Layout>
  );
}

export default function BaseLayout() {
  return (
    <BaseProvider>
      <BasePages />
    </BaseProvider>
  );
}
