import
{
	type AnyRouter,
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterContextProvider,
} from "@tanstack/react-router";
import {render} from "@testing-library/react";
import type {ReactNode} from "react";

/** Renders `ui` at once under a router that knows `/artifact/$id`, so a "Preview source" Link can resolve and navigate. */
export function renderWithPreviewRoute(ui: ReactNode):
{
	router: AnyRouter;
	container: HTMLElement;
}
{
	const rootRoute = createRootRoute();
	const previewRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "artifact/$id",
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren([previewRoute]),
			history: createMemoryHistory(
				{
					initialEntries: ["/"],
				},
			),
		},
	);
	const {container} = render(
		ui,
		{
			wrapper: ({children}) => <RouterContextProvider router={router}>{children}</RouterContextProvider>,
		},
	);
	return {
		router,
		container,
	};
}
