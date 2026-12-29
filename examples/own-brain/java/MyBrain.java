import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.PriorityQueue;

/** A robot brain in Java. Each robot takes the nearest pickup that no other robot drives to, then the nearest drop-off. */
public class MyBrain {
  private static final double CELL = 0.5;
  private static final double MARGIN = 0.4;
  private static final double ROBOT_GAP = 1.5;

  /** A rectangle on the floor, in metres. */
  record Area(double x, double y, double length, double width, double yaw, double speedLimit) {
    boolean contains(double px, double py, double margin) {
      double angle = Math.toRadians(yaw), dx = px - x, dy = py - y;
      return Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle)) <= length / 2 + margin
          && Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle)) <= width / 2 + margin;
    }

    double distance(double px, double py) {
      return Math.hypot(px - x, py - y);
    }
  }

  static class Robot {
    int number;
    double x, y, maxSpeed;
    boolean hasProduct;
    Area goal;
  }

  record Cell(int i, int j, double length) {}

  private final List<Area> walkways, pickups, dropoffs, closed = new ArrayList<>();
  private final List<Robot> robots = new ArrayList<>();
  private final double minX, minY;
  private final int columns, rows;

  MyBrain(JsonObject layout) {
    double metres = "m".equals(layout.get("units").getAsString()) ? 1 : 0.001;
    walkways = areas(layout, "walkways", metres);
    pickups = areas(layout, "pickups", metres);
    dropoffs = areas(layout, "dropoffs", metres);
    for (String group : List.of("obstacles", "pickups", "dropoffs", "chargers", "noGoAreas")) closed.addAll(areas(layout, group, metres));
    for (JsonElement item : layout.getAsJsonArray("robots")) {
      Robot robot = new Robot();
      robot.number = robots.size() + 1;
      robot.x = number(item, "x", 0) * metres;
      robot.y = number(item, "y", 0) * metres;
      robot.maxSpeed = number(item, "maxSpeedMps", 1.4);
      robots.add(robot);
    }
    minX = walkways.stream().mapToDouble(w -> w.x - w.length / 2 - w.width / 2).min().orElseThrow();
    minY = walkways.stream().mapToDouble(w -> w.y - w.length / 2 - w.width / 2).min().orElseThrow();
    columns = (int) ((walkways.stream().mapToDouble(w -> w.x + w.length / 2 + w.width / 2).max().orElseThrow() - minX) / CELL) + 1;
    rows = (int) ((walkways.stream().mapToDouble(w -> w.y + w.length / 2 + w.width / 2).max().orElseThrow() - minY) / CELL) + 1;
  }

  private static double number(JsonElement item, String key, double fallback) {
    JsonElement value = item.getAsJsonObject().get(key);
    return value == null || value.isJsonNull() ? fallback : value.getAsDouble();
  }

  private static List<Area> areas(JsonObject layout, String group, double metres) {
    List<Area> result = new ArrayList<>();
    if (layout.has(group)) {
      for (JsonElement item : layout.getAsJsonArray(group)) {
        result.add(new Area(number(item, "x", 0) * metres, number(item, "y", 0) * metres, number(item, "length", 0) * metres,
            number(item, "width", 0) * metres, number(item, "yaw", 0), number(item, "speedLimitMps", Double.MAX_VALUE)));
      }
    }
    return result;
  }

  /** The decision to change, for example to use the priority of a task. */
  private void chooseGoal(Robot robot) {
    List<Area> stations = robot.hasProduct ? dropoffs : pickups;
    List<Area> free = stations.stream().filter(s -> robots.stream().noneMatch(other -> other != robot && other.goal == s)).toList();
    robot.goal = (free.isEmpty() ? stations : free).stream().min(Comparator.comparingDouble(s -> s.distance(robot.x, robot.y))).orElseThrow();
  }

  private double centerX(int i) { return minX + (i + 0.5) * CELL; }

  private double centerY(int j) { return minY + (j + 0.5) * CELL; }

  /** The whole robot is on a walkway, and clear of stations, racks, closed areas and the other robots. */
  private boolean isFree(Robot robot, int i, int j) {
    if (i < 0 || j < 0 || i >= columns || j >= rows) return false;
    double x = centerX(i), y = centerY(j);
    for (double[] corner : new double[][] {{-1, -1}, {-1, 1}, {1, -1}, {1, 1}}) {
      if (walkways.stream().noneMatch(w -> w.contains(x + corner[0] * MARGIN, y + corner[1] * MARGIN, 0))) return false;
    }
    return closed.stream().noneMatch(area -> area.contains(x, y, MARGIN))
        && robots.stream().noneMatch(other -> other != robot && Math.hypot(other.x - x, other.y - y) < ROBOT_GAP);
  }

  /** The shortest way over free cells to the free cell nearest to the goal. Returns the points after the robot's own cell. */
  private List<double[]> route(Robot robot) {
    int startI = (int) ((robot.x - minX) / CELL), startJ = (int) ((robot.y - minY) / CELL);
    double[][] length = new double[columns][rows];
    Cell[][] before = new Cell[columns][rows];
    for (double[] column : length) Arrays.fill(column, Double.MAX_VALUE);
    PriorityQueue<Cell> open = new PriorityQueue<>(Comparator.comparingDouble(Cell::length));
    Cell start = new Cell(startI, startJ, 0), best = start;
    length[startI][startJ] = 0;
    open.add(start);
    while (!open.isEmpty()) {
      Cell cell = open.poll();
      if (cell.length > length[cell.i][cell.j]) continue;
      if (robot.goal.distance(centerX(cell.i), centerY(cell.j)) < robot.goal.distance(centerX(best.i), centerY(best.j))) best = cell;
      for (int di = -1; di <= 1; di++) {
        for (int dj = -1; dj <= 1; dj++) {
          int i = cell.i + di, j = cell.j + dj;
          double total = cell.length + Math.hypot(di, dj);
          if (!isFree(robot, i, j) || total >= length[i][j]) continue;
          length[i][j] = total;
          before[i][j] = cell;
          open.add(new Cell(i, j, total));
        }
      }
    }
    List<double[]> points = new ArrayList<>();
    for (Cell cell = best; cell != start; cell = before[cell.i][cell.j]) points.add(0, new double[] {centerX(cell.i), centerY(cell.j)});
    return points;
  }

  private void step(RobotLink link) {
    for (Robot robot : robots) {
      Double[] location = link.location(robot.number);
      robot.x = location[0];
      robot.y = location[1];
    }
    for (Robot robot : robots) {
      if (robot.goal == null) chooseGoal(robot);
      List<double[]> route = route(robot);
      double reach = Math.hypot(robot.goal.length, robot.goal.width) / 2 + 1.5;
      if (route.size() <= 1 && robot.goal.distance(robot.x, robot.y) < reach) {
        robot.hasProduct = !robot.hasProduct;
        chooseGoal(robot);
        route = route(robot);
      }
      double[] next = route.isEmpty() ? new double[] {robot.x, robot.y} : route.get(Math.min(1, route.size() - 1));
      double limit = walkways.stream().filter(w -> w.contains(robot.x, robot.y, 0)).mapToDouble(Area::speedLimit).min().orElse(robot.maxSpeed);
      link.drive(robot.number, next[0], next[1], route.isEmpty() ? 0 : Math.min(robot.maxSpeed, limit));
      link.show(robot.number, robot.hasProduct ? "to drop-off" : "to pickup", robot.hasProduct);
    }
  }

  public static void main(String[] args) throws Exception {
    String text = Files.readString(Path.of(System.getenv("STUDIO_LAYOUT")));
    MyBrain brain = new MyBrain(JsonParser.parseString(text).getAsJsonObject());
    double[][] starts = brain.robots.stream().map(robot -> new double[] {robot.x, robot.y}).toArray(double[][]::new);
    RobotLink link = RobotLink.start(System.getenv("STUDIO_OPCUA_ENDPOINT"), starts);
    System.out.println("[brain] Java brain with " + starts.length + " robots");
    while (true) {
      brain.step(link);
      Thread.sleep(100);
    }
  }
}
