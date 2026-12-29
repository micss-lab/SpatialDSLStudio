# Your own robot brain

Two small robot brains for the Smart Warehouse. Each one can replace the brain
that Studio generates. The guide is
[Your Own Robot Brain](../../docs/user-guide/own-robot-brain.md).

| Example | What it shows |
| --- | --- |
| [`my_brain.py`](my_brain.py) | Your own decisions, with the route planner and the OPC UA server of the generated brain |
| [`java/`](java) | A brain that uses nothing from Studio but the layout file. `RobotLink.java` is the OPC UA server, and `MyBrain.java` has the decisions and the route search |

`my_brain.py` comes with the Smart Warehouse Omniverse USD configuration, in
**My Files**. To use the Java brain:

1. In **My Files**, add `pom.xml`, `MyBrain.java` and `RobotLink.java`. Give them
   the paths `own-brain-java/pom.xml`, `own-brain-java/MyBrain.java` and
   `own-brain-java/RobotLink.java`.
2. Generate the code. On your computer, with Java 17 and Maven:

   ```bash
   python3 omniverse-assets/warehouse_sim/run_standin_sim.py --brain "mvn -q -f own-brain-java/pom.xml compile exec:java"
   ```

3. In **Run on Kaggle**, type this in **Robot brain**. It also installs Java and
   Maven:

   ```bash
   apt-get -qq update && apt-get -qq install -y maven openjdk-17-jdk-headless >/dev/null && mvn -q -f own-brain-java/pom.xml compile exec:java
   ```
