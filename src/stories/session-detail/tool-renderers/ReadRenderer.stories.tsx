import type {Meta, StoryObj} from "@storybook/react-vite";
import {ReadRenderer} from "../../../components/tool-renderers/read-renderer";
import type {ClientToolCall} from "../../../components/tool-renderers/types";

function makeToolCall(
	overrides: Partial<ClientToolCall> &
	{
		input: ClientToolCall["input"];
	},
): ClientToolCall
{
	return {
		id: "tool-read-1",
		name: "Read",
		param: "",
		sourceUuid: "uuid-1",
		...overrides,
	};
}

const meta =
{
	title: "Session Detail/Tool Renderers/ReadRenderer",
	component: ReadRenderer,
} satisfies Meta<typeof ReadRenderer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithLineNumbers: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					file_path: "/Users/craig/projects/app/src/index.ts",
				},
				param: "/Users/craig/projects/app/src/index.ts",
				result: '1\timport express from "express";\n2\t\n3\tconst app = express();\n4\tapp.listen(3000);',
			},
		),
	},
};

export const PythonFile: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					file_path: "/Users/craig/projects/app/src/main.py",
				},
				param: "/Users/craig/projects/app/src/main.py",
				result: '1\timport os\n2\tfrom pathlib import Path\n3\t\n4\tdef main():\n5\t    root = Path(os.getcwd())\n6\t    for item in root.iterdir():\n7\t        if item.is_file():\n8\t            print(f"Found: {item.name}")\n9\t\n10\tif __name__ == "__main__":\n11\t    main()',
			},
		),
	},
};

export const JsonFile: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					file_path: "/Users/craig/projects/app/package.json",
				},
				param: "/Users/craig/projects/app/package.json",
				result: '1\t{\n2\t  "name": "my-app",\n3\t  "version": "1.0.0",\n4\t  "dependencies": {\n5\t    "express": "^4.18.0",\n6\t    "typescript": "^5.0.0"\n7\t  },\n8\t  "scripts": {\n9\t    "start": "node dist/index.js",\n10\t    "build": "tsc"\n11\t  }\n12\t}',
			},
		),
	},
};

export const Notebook: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					file_path: "/tmp/fake.ipynb",
				},
				param: "/tmp/fake.ipynb",
				result: '<cell id="intro"><cell_type>markdown</cell_type># Fake notebook\n\nSome *markdown* source.</cell id="intro">\n<cell id="add">x = 1\nprint(x)</cell id="add">\n1\n<cell id="color">print("\\033[31mred\\033[0m")</cell id="color">\n\u001b[31mred\u001b[0m\n<cell id="empty"></cell id="empty">\n<cell id="stats"><language>r</language>mean(c(1, 2, 3))</cell id="stats">\n[1] 2\n... (12 more lines)',
			},
		),
	},
};

export const FileNotFound: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					file_path: "/missing/file.ts",
				},
				param: "/missing/file.ts",
				result: "File does not exist. Note: your current working directory is /Users/craig/projects/app.",
				isError: true,
			},
		),
	},
};

export const OtherError: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					file_path: "/tmp/fake.txt",
				},
				param: "/tmp/fake.txt",
				result: "File content (300KB) exceeds maximum allowed size (256KB).",
				isError: true,
			},
		),
	},
};

export const EmptyFile: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					file_path: "/tmp/fake.txt",
				},
				param: "/tmp/fake.txt",
				result: "",
				resultMeta:
				{
					fileNote:
					{
						kind: "empty",
					},
				},
			},
		),
	},
};

export const PdfPages: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					file_path: "/tmp/fake.pdf",
				},
				param: "/tmp/fake.pdf",
				result: "PDF pages extracted: 3 page(s) from /tmp/fake.pdf",
				resultMeta:
				{
					fileNote:
					{
						kind: "pdf",
						bytes: 577,
						pages: 3,
					},
				},
			},
		),
	},
};
