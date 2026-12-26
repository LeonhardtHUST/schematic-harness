module count3(input logic clk, rst, en, output logic q0, q1, q2);
  logic c1, c2;
  always_comb begin
    c1 = en & q0;
    c2 = c1 & q1;
  end
  always_ff @(negedge clk)
    if (rst) begin
      q0 <= 1'b0;
      q1 <= 1'b0;
      q2 <= 1'b0;
    end else begin
      q0 <= q0 ^ en;
      q1 <= q1 ^ c1;
      q2 <= q2 ^ c2;
    end
endmodule
