module lanes(input wire [3:0] A, input wire [0:3] B, output wire [4:7] Y);
  wire [7:4] T;
  assign T = A ^ B;
  assign Y[4:5] = T[5:4] ^ 2'b10;
  assign Y[6] = ~T[7];
  assign Y[7] = T[6] | A[1];
endmodule
