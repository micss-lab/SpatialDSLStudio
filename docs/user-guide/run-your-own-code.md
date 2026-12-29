# Run Your Own Code

Studio can run generated code on Kaggle, a service of Google with free computers
and GPUs. When the run is complete, Studio sends you a notification and plays
the recording in the 3D scene of your model.

This works for each language that you make in Studio, and for code in any
programming language. Studio does not know what your code does. It knows only
two things:

- A **run notebook** in the generated files says how to run the code.
- The code writes a **recording**, and Studio reads it.

## Which way to use

| You have | Do this |
| --- | --- |
| A ready configuration of Studio | Nothing to prepare. The Smart Warehouse Omniverse configuration and the behaviour controller have a run notebook |
| Your own templates, and one command that runs the code | Type the command in **Run on Kaggle** |
| A run with more steps, such as an installation | Give Studio your own notebook |
| Your own program, such as another robot controller | Add it in [My Files](code-generation.md#add-your-own-files), and give the command that starts it |
| Your own robot brain for the Smart Warehouse | See [Your Own Robot Brain](own-robot-brain.md) |
| Code that runs on your own computer | Import the recording in **Simulation Results** |

## Test it yourself first

There are three ways to run the same files. Each one gives a recording for
Studio, so you can start with the fastest.

| Way | Use it to | You need |
| --- | --- | --- |
| [On your computer](#on-your-computer) | Test a change in seconds | The programming language on your computer |
| [By hand at Kaggle](#by-hand-at-kaggle-or-google-colab) | See each cell and its errors while it runs | A Kaggle account, no key in Studio |
| [**Run on Kaggle**](#start-a-run) | Get the report without more steps | A Kaggle key in Studio |

### On your computer

1. Generate the code, and click **Download All** in **Generated Files**.
2. Unpack the ZIP file, and open a terminal in its folder.
3. Start the code with the command of the run. For the behaviour controller:

   ```bash
   python3 main.py --simulate 600 --devices --record observations.jsonl
   ```

   If your own command uses `$STUDIO_RESULTS`, set it first:

   ```bash
   export STUDIO_RESULTS="$PWD/results" && mkdir -p "$STUDIO_RESULTS"
   ```

4. In **Simulation Results**, click **Import report or recording** and choose
   `observations.jsonl`. Select the model, and click **Save report**.

When you change a file on your computer, upload it in **My Files** too. If not,
the next generation has the old file.

### By hand at Kaggle or Google Colab

1. Generate the code, and click **Run on Kaggle**. You do not need a key.
2. Answer the questions, and click **Download the notebook** and **Download the
   files**. Do not unpack the ZIP file.
3. At [kaggle.com/code](https://www.kaggle.com/code), click **New Notebook**.
   Select **File > Import Notebook** and give it `studio-run-by-hand.ipynb`.
4. Select **File > Upload input > Upload dataset**, and give it the ZIP file.
   Keep **Private**.
5. Click **Run All**. The first cell finds the files.
6. Download `observations.jsonl` from the folder `results` in **Output**, and
   import it in **Simulation Results**.

At Google Colab, upload the notebook, put the ZIP file in the **Files** panel,
and select **Runtime > Run all**. The notebook also works in Jupyter on your
computer: put it in a new folder with the ZIP file.

After a new generation, use the new ZIP file and remove the old one.

## Connect Kaggle

You do this one time.

1. Make a [Kaggle](https://www.kaggle.com) account, and verify your phone number.
   Kaggle gives a GPU and an internet connection only to verified accounts.
2. In your [Kaggle settings](https://www.kaggle.com/settings), make an API token.
3. In Studio, open **Code Generation**, generate the code, and click **Run on
   Kaggle** in **Generated Files**.
4. Paste the token and click **Save key**.

Each user has their own key. Studio encrypts it and does not show it again. To
delete it, click **Remove key**. Kaggle can also cancel the token in its
settings.

## Start a run

1. Generate the code, and click **Run on Kaggle**.
2. Answer the questions. They come from the run notebook.
3. Click **Start run**. You can close Studio.
4. When the notification comes, click it. Studio opens the report.

**Simulation Results** shows each run and its status. A GPU run can wait for some
minutes until Kaggle has a free machine, or for hours when Kaggle is busy. Studio
waits for one day. Click **Stop** to end a run. If a run fails, you see the last
lines of its log.

You can have two active runs. Studio sends the generated files to a private
dataset in your Kaggle account, and removes them after the run. The private
notebook with its log stays there. **Stop** deletes the notebook, because that is
the only way to end a run from outside Kaggle.

## See the run

**Recording** in the report plays the run:

- The elements that moved follow their recorded path in the 3D scene.
- Below the scene, you see the state of each element that follows a behaviour.
- Use the slider to go to a time, and **Speed** to play faster.

The report also shows the spatial rules that the run broke, the elements that
were not at their place, and each behaviour step.

## Add your own code

### With a command

If no template makes a run notebook, **Run on Kaggle** asks for a command. For
example:

```bash
python3 main.py --record "$STUDIO_RESULTS/observations.jsonl"
```

```bash
javac *.java && java Main "$STUDIO_RESULTS/observations.jsonl"
```

The command starts in the folder with the generated files. Your files from
**My Files** are in the same folder. Studio makes a small notebook from the
command and adds it to **My Files**. You can change the command at each run.

Before the start, **Run on Kaggle** names your own files that it sends. If you
change one of them, generate the code again.

### With a notebook

Click **Choose a notebook (.ipynb)**, or upload the notebook in **My Files**. A
configuration can have one run notebook. A notebook can also come from a template
with an output filename that ends in `.ipynb`. Put its text in a
[raw block](code-generation.md#raw-blocks), so that Studio does not read its
braces as template code.

Studio adds a cell at the start of the notebook. It unpacks the generated files
and sets two environment variables:

| Variable | Meaning |
| --- | --- |
| `STUDIO_BUNDLE` | The folder with the generated files |
| `STUDIO_RESULTS` | The folder for the results |

The notebook metadata has the settings of the machine and the questions for the
user:

```json
{
  "kaggle": { "isGpuEnabled": true, "accelerator": "nvidiaTeslaT4", "isInternetEnabled": true },
  "spatialdsl": {
    "timeoutMinutes": 60,
    "settings": [
      { "name": "SECONDS", "type": "number", "label": "Simulated seconds", "default": 120, "min": 1, "max": 600 }
    ]
  }
}
```

- `kaggle`: Kaggle writes this part itself when you download a notebook from it.
- `timeoutMinutes`: Kaggle stops the run after this time. The default is 60, and
  the highest value is 540.
- `settings`: each one becomes a question in **Run on Kaggle** and a Python
  variable in the notebook.

| Type | The user sees | The variable has |
| --- | --- | --- |
| `number` | A number field, with `min` and `max` | A number |
| `text` | A text field | A text |
| `choice` | A list with `options` | The `value` of one option |
| `choices` | Check boxes with `options` | A list of values |
| `consent` | A check box that the user must select, with a link in `url` | `True` |

Give the default values in a cell with the tag `parameters`. Studio puts the
answers of the user in a cell after it. Without Studio, the notebook uses the
default values.

## Write a recording

A recording is a text file with the name `observations.jsonl`. Each line is one
JSON object. The first line names the format and your program:

```json
{"schema": "spatialdsl.observations/1", "source": "my program"}
```

If your program moves elements, also give `controlledElementIds`, a list of their
IDs. Studio then expects that they move, and does not report it as a placement
finding.

Then write one line for each fact, in the order of time. Use the IDs of the
model: templates have them as `{{id}}`.

Where an element is:

```json
{"t": 1.5, "elementId": "3f0c...", "x": 2.0, "y": 0.5, "z": 0, "yaw": 90}
```

- `t`: the time in seconds.
- `x`, `y`, `z`: the position in **metres**, with `z` up. It is the centre of the
  base of the element, as in the model. The model itself uses millimetres.
- `yaw`: the rotation around the vertical axis in degrees, counterclockwise.
- All positions of one moment have the same `t`. Write each element that you
  record at each moment.

Which behaviour step an element made:

```json
{"kind": "transition", "t": 1.5, "ownerId": "3f0c...", "behaviourId": "...", "transitionId": "...", "from": "...", "to": "..."}
```

- `ownerId`: the element that follows the behaviour.
- `from` and `to`: the IDs of the states or places before and after the step.

A recording can have positions, steps, or both. Each `observations.jsonl` in
`STUDIO_RESULTS` becomes one report, so write one folder for each variant of the
run. If there is a file `authored.jsonl` with the positions from before the run,
the report also shows what the simulator moved at the start.

## Use another machine

The recording does not have to come from Kaggle. Run the code on your computer,
on Google Colab or on a real installation, and write a recording there. In
**Simulation Results**, click **Import report or recording** and choose the
`.jsonl` file. The model must have the same element IDs as the model that made
the code.

## Problems

| What you see | What to do |
| --- | --- |
| `Kaggle does not know this API token` | Make a new token in the Kaggle settings and paste all of it |
| The run stays at **Waiting for a machine** | Kaggle has no free GPU now. The run starts later. Studio stops the wait after 24 hours |
| `Maximum batch GPU session count of 2 reached` | Your Kaggle account runs two GPU notebooks already. Wait until one stops, or stop one at Kaggle, and start the run again |
| `it wrote no observations.jsonl` | The code did not write the file in `$STUDIO_RESULTS`. Look at the log with **Open at Kaggle** |
| `it belongs to a different model or generation` | Generate the code again from this model |
| `Add the ZIP file of Studio` | The notebook did not find the files. At Kaggle, add the ZIP file as a dataset. Elsewhere, put it in the folder of the notebook |
| `Keep only one of these` | The notebook found the files more than one time, for example an old ZIP file. Remove the others |
| `The generated files have 2 notebooks` | Keep one notebook, in **My Files** or in the templates |

## Glossary

- **API token**: a secret text that lets Studio use your Kaggle account. Do not share it.
- **Dataset**: files that a Kaggle notebook can read.
- **GPU**: a processor for graphics and simulation.
- **JSON**: a text format for data.
- **Notebook**: a file with cells of code that run one after the other.
- **Recording**: the file in which the code writes what happened, and when.
- **Run notebook**: the notebook in the generated files that says how to run them.
