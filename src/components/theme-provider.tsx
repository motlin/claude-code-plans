import {useEffect, useMemo, useState} from "react";

import {type Theme, ThemeProviderContext} from "./theme-context";

function isTheme(value: string | null): value is Theme
{
	return value === "dark" || value === "light" || value === "system";
}

export function ThemeProvider({
	children,
	defaultTheme = "system",
	storageKey = "theme",
}: {
	children: React.ReactNode;
	defaultTheme?: Theme;
	storageKey?: string;
})
{
	const [theme, setTheme] = useState<Theme>(defaultTheme);

	useEffect(() =>
	{
		const stored = localStorage.getItem(storageKey);
		if (isTheme(stored)) setTheme(stored);
	}, [storageKey]);

	useEffect(() =>
	{
		const root = document.documentElement;
		const apply = (resolved: "light" | "dark") =>
		{
			root.classList.remove("light", "dark");
			root.classList.add(resolved);
			root.style.colorScheme = resolved;
		};

		if (theme === "system")
		{
			const mql = window.matchMedia("(prefers-color-scheme: dark)");
			const handler = (e: MediaQueryListEvent) =>
			{
				apply(e.matches ? "dark" : "light");
			};
			apply(mql.matches ? "dark" : "light");
			mql.addEventListener("change", handler);
			return () =>
			{
				mql.removeEventListener("change", handler);
			};
		}

		apply(theme);
		return undefined;
	}, [theme]);

	const value = useMemo(
		() => (
		{
			theme,
			setTheme: (t: Theme) =>
			{
				localStorage.setItem(storageKey, t);
				setTheme(t);
			},
		}),
		[theme, storageKey],
	);

	return <ThemeProviderContext.Provider value={value}>{children}</ThemeProviderContext.Provider>;
}
