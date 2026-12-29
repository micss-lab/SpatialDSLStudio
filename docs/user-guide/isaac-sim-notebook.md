# Isaac Sim on Kaggle or Google Colab

Run the generated Smart Warehouse scene in NVIDIA Isaac Sim on a GPU of Kaggle
or Google Colab. You do not install Isaac Sim and you do not rent a machine.

Studio can do all of it: generate the code and click **Run on Kaggle**. Studio
starts the run, sends you a notification when it is complete, and plays the
recording in 3D. See [Run Your Own Code](run-your-own-code.md). A configuration
that you imported before 27 December 2026 does not have the notebook. Import it
again, or add the notebook in **Run on Kaggle**.

The steps on this page are for a run that you start yourself.

The run has no screen. You get a recording of the robots, not a live picture.
To watch the robots while they move, use [NVIDIA Brev](end-to-end-omniverse.md).

## Which service

| | Kaggle | Google Colab | NVIDIA Brev |
| --- | --- | --- | --- |
| Price | Free | Free or paid, by compute unit | Paid, by hour |
| GPU time | 30 hours each week, in the test account | Depends on the plan | As long as you pay |
| Live picture of the robots | No | No | Yes |
| Recording for **Simulation Results** | Yes | Yes | Yes |
| Runs when you close the page | Yes, with **Save Version** | No | Yes |

The services can change their limits. Look at your account before you start.

## Before you start

- A Kaggle account with a verified phone number, or a Google account. Kaggle
  gives internet and a GPU only to verified accounts.
- The ZIP file of the Smart Warehouse scene. See Steps 1 to 3 of
  [End-to-End: Smart Warehouse to Isaac Sim](end-to-end-omniverse.md).
- The notebook
  [`isaac_sim_without_screen.ipynb`](../../examples/isaac-notebook/isaac_sim_without_screen.ipynb).
- Read the
  [NVIDIA license](https://docs.isaacsim.omniverse.nvidia.com/latest/common/NVIDIA_Omniverse_License_Agreement.html).

## Run on Kaggle

1. Open [kaggle.com/code](https://www.kaggle.com/code) and click **New
   Notebook**. A new notebook is private.
2. Select **File > Import Notebook**, give it the notebook file, and click
   **Import**. This also selects the GPU and the internet connection.
3. Select **File > Upload input > Upload dataset**. Give it the ZIP file, type a
   title, keep **Private**, and click **Create**.
4. In **Settings > Accelerator**, make sure that **GPU T4 x2** is selected.
5. In the first code cell, set `ACCEPT_NVIDIA_LICENSE` to `True` if you accept the
   license. Set `SIMULATED_SECONDS` and `MODES`.
6. Click **Save Version**, keep **Save & Run All (Commit)**, and click **Save**.
   Kaggle runs the notebook on its own machine, and you can close the page.
7. When the run is complete, open the notebook and download `results.zip` from
   **Output**.

To follow the run on the page, click **Run All** in place of step 6. When it is
complete, click the power button. An open session uses GPU time also when
nothing runs.

## Run on Google Colab

1. Open [colab.research.google.com](https://colab.research.google.com) and
   select **File > Upload notebook**.
2. Select **Runtime > Change runtime type > T4 GPU**. Isaac Sim does not support
   the A100 and H100 GPUs, because they cannot draw.
3. Do step 5 of the Kaggle steps.
4. Select **Runtime > Run all**. A cell asks for the ZIP file.
5. Keep the page open. The browser downloads `results.zip` at the end.
6. Select **Runtime > Disconnect and delete runtime**.

## Settings

| Setting | Meaning |
| --- | --- |
| `SIMULATED_SECONDS` | The length of each recorded run |
| `MODES` | How the robots move. `kinematic`: the simulator puts each robot at its position. `dynamic`: physics moves the body of the robot. `articulation`: physics turns the wheels, and the wheels move the robot |
| `ROBOT_BRAIN` | The command that starts [your own robot brain](own-robot-brain.md). Empty: the brain that Studio generated |

Measured with a T4 GPU in December 2026:

| Part | Kaggle | Colab with high memory |
| --- | --- | --- |
| Install | 4 minutes | 2 minutes |
| First start of Isaac Sim | 11 minutes | 6 minutes |
| `kinematic`, 120 seconds of simulation | 2.5 minutes | 2.5 minutes |
| `dynamic` or `articulation`, 120 seconds of simulation | 5 minutes | 4 minutes |

One run of all three modes used 27 minutes on Kaggle.

## What you get

`results.zip` has one folder for each mode:

| File | Contents |
| --- | --- |
| `observations.jsonl` | The position of each element over time, and each behaviour step of the robots |
| `sim.log` | The messages of the simulator |
| `brain.log` | The messages of the robot brain |

`authored.jsonl` beside the folders has the positions in the scene before the run.

To see the results in Studio, open **Simulation Results**, click **Import report
or recording** and choose `observations.jsonl`. Studio plays the recording and
shows the rules that the run broke, the behaviour steps, and
[the estimate next to the simulation](end-to-end-omniverse.md#compare-a-run-with-the-estimate).

## Problems

| What you see | What to do |
| --- | --- |
| `Setup of graphics failed` | The service has a new graphics driver, and NVIDIA does not have its files at the usual address. Start again on another day, or use the other service |
| `nvidia-smi` is not found | The notebook has no GPU. Select one in the settings |
| The first start does not show progress for some minutes | This is normal. Isaac Sim prepares its graphics programs only one time in each session |
| `Your robot brain failed in the quick simulator` | Read the lines above it, and test the brain [on your computer](own-robot-brain.md#test-it-in-the-quick-simulator) |
| `wrote no recording` | Read the last lines of `sim.log` in the output of the cell |

## Glossary

- **Notebook**: a page with cells of code that you run in a browser.
- **GPU**: a processor for graphics. Isaac Sim needs one from NVIDIA.
- **Session**: the time that a service keeps a machine for you. The machine and its files are gone after it.
- **Dataset**: files that you give to a Kaggle notebook.
- **Robot brain**: the program that plans the routes and gives tasks to the robots.
