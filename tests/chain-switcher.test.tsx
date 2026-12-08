// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, expect, test } from "vitest";
import ChainSwitcher from "~/components/layout/ChainSwitcher";
import { chainForPath } from "~/lib/chains";

afterEach(cleanup);

function App() {
  const { pathname } = useLocation();
  return (
    <>
      <ChainSwitcher current={chainForPath(pathname)} />
      <output>{pathname}</output>
    </>
  );
}

test("the dropdown moves between Starknet and Base", () => {
  render(
    <MemoryRouter initialEntries={["/dashboard/yield"]}>
      <App />
    </MemoryRouter>
  );
  const open = () => fireEvent.click(screen.getByRole("button", { name: /^Network:/ }));
  const path = () => screen.getByRole("status").textContent;

  open();
  // Choosing the chain you are on keeps your page.
  fireEvent.click(screen.getByRole("menuitemradio", { name: /Starknet/ }));
  expect(path()).toBe("/dashboard/yield");

  open();
  fireEvent.click(screen.getByRole("menuitemradio", { name: /Base/ }));
  expect(path()).toBe("/base");
  expect(screen.queryByRole("menu")).toBeNull();

  open();
  fireEvent.click(screen.getByRole("menuitemradio", { name: /Starknet/ }));
  expect(path()).toBe("/dashboard");
});
