module wide(input logic [0:7] data, output logic [15:8] q,
            input logic clk, rst, en, output logic [0:7] mix);
  logic [4:11] stage;
  assign mix = q ^ stage;
  always_ff @(negedge clk) begin
    if (rst) begin
      q <= 8'b00000000;
      stage <= 8'b10100101;
    end else begin
      stage <= en ? data : stage;
      q <= en ? stage : q;
    end
  end
endmodule
